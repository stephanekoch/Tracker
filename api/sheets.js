// Tracker — Supabase direct API (replaces Google Apps Script proxy)
const SUPABASE_URL = 'https://bhyjfyjydbaeoxipvsqq.supabase.co';
const SUPABASE_KEY = 'sb_publishable_N4rk_9nA_oVu6AHC8qW4tQ_pARMMDLW';

const sb = (path, opts = {}) => fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
  ...opts,
  headers: {
    'apikey': SUPABASE_KEY,
    'Authorization': `Bearer ${SUPABASE_KEY}`,
    'Content-Type': 'application/json',
    'Prefer': opts.prefer || 'return=minimal',
    ...opts.headers,
  },
});

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') return res.status(200).end();

  try {
    if (req.method === 'GET') {
      const action = req.query.action || 'getAll';

      if (action === 'getAll') {
        const r = await sb('tracker_entries?select=*&order=date');
        const rows = await r.json();
        if (!r.ok) throw new Error(JSON.stringify(rows));
        return res.status(200).json({
          rows: rows.map(mapOut),
          foodGoals: await foodGoals(),
          scriptVersion: 'supabase-v4'
        });
      }

      if (action === 'getRow') {
        const date = req.query.date;
        const r = await sb(`tracker_entries?date=eq.${date}&select=*`);
        const rows = await r.json();
        if (!r.ok) throw new Error(JSON.stringify(rows));
        if (!rows.length) return res.status(200).json({ error: 'Date not found: ' + date });
        return res.status(200).json(mapOut(rows[0]));
      }

      if (action === 'getGoal') {
        const r = await sb('tracker_goal?select=*&order=created_at.desc&limit=1');
        const rows = await r.json();
        if (!r.ok) throw new Error(JSON.stringify(rows));
        if (!rows.length) return res.status(200).json({ goal: null });
        const g = rows[0];
        return res.status(200).json({
          goal: {
            targetWeight: g.target_weight,
            deadline: g.deadline,
            rate: g.rate || 'medium',
            createdDate: g.created_date || (g.created_at ? g.created_at.split('T')[0] : ''),
            startWeight: g.start_weight,
          }
        });
      }

      if (action === 'getFood') {
        const date = req.query.date;
        if (!/^\d{4}-\d{2}-\d{2}$/.test(date || '')) return res.status(400).json({ error: 'date required' });
        const r = await sb(`tracker_food?date=eq.${date}&select=id,date,meal,name,kcal,protein,created_at&order=created_at`);
        const rows = await r.json();
        if (!r.ok) throw new Error(JSON.stringify(rows));
        return res.status(200).json({ date, items: rows.map(foodOut) });
      }

      if (action === 'diag') {
        return res.status(200).json({ ok: true, backend: 'supabase', scriptVersion: 'supabase-v3' });
      }

      return res.status(400).json({ error: 'Unknown action' });
    }

    if (req.method === 'POST') {
      const payload = typeof req.body === 'string' ? JSON.parse(req.body) : req.body;
      const action = payload.action;

      if (action === 'saveRow') {
        // Only write what the app sent. Auto fields (gym/steps/bodyweight/calories/sleep)
        // are sent only when typed in by hand, and are then listed in manualFields so
        // the automatic sync leaves them alone.
        const row = mapIn(payload);
        const r = await sb('tracker_entries?on_conflict=date', {
          method: 'POST',
          prefer: 'return=minimal,resolution=merge-duplicates',
          body: JSON.stringify(row),
        });
        if (!r.ok) { const e = await r.text(); throw new Error(e); }
        return res.status(200).json({ success: true, date: payload.date });
      }

      if (action === 'addFood') {
        const date = payload.date, meal = String(payload.meal || '');
        const name = String(payload.name || '').trim().slice(0, 120);
        const kcal = parseInt(String(payload.kcal || '').replace(/[^0-9]/g, ''), 10);
        const praw = payload.protein === '' || payload.protein == null ? null : parseFloat(String(payload.protein).replace(',', '.'));
        if (!/^\d{4}-\d{2}-\d{2}$/.test(date || '')) return res.status(400).json({ error: 'date required' });
        if (!MEALS.includes(meal)) return res.status(400).json({ error: 'meal must be one of ' + MEALS.join(', ') });
        if (!name) return res.status(400).json({ error: 'Add a name' });
        if (!kcal || kcal < 0 || kcal > 10000) return res.status(400).json({ error: 'Add the calories' });
        if (praw !== null && (!isFinite(praw) || praw < 0 || praw > 1000)) return res.status(400).json({ error: 'Protein should be grams' });
        const r = await sb('tracker_food?select=id,date,meal,name,kcal,protein,created_at', {
          method: 'POST', prefer: 'return=representation',
          body: JSON.stringify({ date, meal, name, kcal, protein: praw === null ? null : Math.round(praw * 10) / 10 }),
        });
        const out = await r.json();
        if (!r.ok) throw new Error(JSON.stringify(out));
        const totals = await recomputeDay(date);
        return res.status(200).json({ success: true, item: foodOut(out[0]), totals });
      }

      if (action === 'deleteFood') {
        const id = String(payload.id || '');
        if (!/^[0-9a-f-]{36}$/i.test(id)) return res.status(400).json({ error: 'id required' });
        const r = await sb(`tracker_food?id=eq.${id}&select=date`, { method: 'DELETE', prefer: 'return=representation' });
        const gone = await r.json();
        if (!r.ok) throw new Error(JSON.stringify(gone));
        const date = (gone[0] && gone[0].date) || payload.date;
        const totals = date ? await recomputeDay(date) : null;
        return res.status(200).json({ success: true, totals });
      }

      if (action === 'saveFoodGoals') {
        const k = parseInt(payload.kcal, 10), p = parseInt(payload.protein, 10);
        await setSettingRow('food_kcal_target', k > 0 ? String(k) : '');
        await setSettingRow('food_protein_target', p > 0 ? String(p) : '');
        return res.status(200).json({ success: true, foodGoals: await foodGoals() });
      }

      if (action === 'saveGoal') {
        // Insert the new goal first; only remove older goals once it has landed
        const r = await sb('tracker_goal?select=id', {
          method: 'POST',
          prefer: 'return=representation',
          body: JSON.stringify({
            target_weight: parseFloat(payload.targetWeight) || null,
            deadline: payload.deadline || null,
            rate: payload.rate ? String(payload.rate) : 'medium',
            start_weight: parseFloat(payload.startWeight) || null,
            created_date: payload.createdDate || null,
          }),
        });
        const inserted = await r.json();
        if (!r.ok) { return res.status(500).json({ success: false, error: JSON.stringify(inserted) }); }
        const newId = inserted[0] && inserted[0].id;
        if (newId) {
          await sb(`tracker_goal?id=neq.${newId}`, { method: 'DELETE' });
        }
        return res.status(200).json({ success: true });
      }

      if (action === 'deleteGoal') {
        const r = await sb('tracker_goal?id=neq.00000000-0000-0000-0000-000000000000', { method: 'DELETE' });
        if (!r.ok) { return res.status(500).json({ success: false, error: await r.text() }); }
        return res.status(200).json({ success: true });
      }

      return res.status(400).json({ error: 'Unknown action' });
    }

  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
}

function mapOut(r) {
  return {
    date: r.date,
    gym: r.gym || false,
    mood: r.mood || '',
    vitalityPoints: r.vitality_points || 0,
    steps: r.steps ? String(r.steps) : '',
    bodyweight: r.bodyweight ? String(r.bodyweight) : '',
    calories: r.calories ? String(r.calories) : '',
    protein: r.protein != null ? String(r.protein) : '',
    sleep: r.sleep || '',
    hackChinese: r.hack_chinese || false,
    hackChineseWords: r.hack_chinese_words ? String(r.hack_chinese_words) : '',
    duChinese: r.du_chinese || false,
    yoyoChinese: r.yoyo_chinese || false,
    manualFields: r.manual_fields || [],
    autoValues: r.auto_values || {},
    scriptVersion: 'supabase-v3',
  };
}

function mapIn(d) {
  const has = k => Object.prototype.hasOwnProperty.call(d, k);
  const out = { date: d.date };
  if (has('gym')) out.gym = !!d.gym;
  if (has('mood')) out.mood = d.mood || null;
  if (has('steps')) out.steps = d.steps ? parseInt(String(d.steps).replace(/,/g,'')) || null : null;
  if (has('bodyweight')) out.bodyweight = d.bodyweight ? parseFloat(d.bodyweight) || null : null;
  if (has('calories')) out.calories = d.calories ? parseInt(d.calories) || null : null;
  if (has('sleep')) out.sleep = d.sleep || null;
  if (has('hackChinese')) out.hack_chinese = !!d.hackChinese;
  if (has('hackChineseWords')) out.hack_chinese_words = d.hackChineseWords ? parseInt(d.hackChineseWords) || null : null;
  if (has('duChinese')) out.du_chinese = !!d.duChinese;
  if (has('yoyoChinese')) out.yoyo_chinese = !!d.yoyoChinese;
  if (has('manualFields')) out.manual_fields = Array.isArray(d.manualFields) ? d.manualFields : [];
  return out;
}

const MEALS = ['breakfast', 'lunch', 'dinner', 'snacks'];

function foodOut(r) {
  return { id: r.id, date: r.date, meal: r.meal, name: r.name, kcal: r.kcal, protein: r.protein == null ? null : Number(r.protein) };
}

// The day's calories and protein are the sum of its food log
async function recomputeDay(date) {
  const r = await sb(`tracker_food?date=eq.${date}&select=kcal,protein`);
  const rows = await r.json();
  if (!r.ok) throw new Error(JSON.stringify(rows));
  const kcal = rows.reduce((a, x) => a + (x.kcal || 0), 0);
  const withP = rows.filter(x => x.protein != null);
  const protein = withP.length ? Math.round(withP.reduce((a, x) => a + Number(x.protein), 0) * 10) / 10 : null;
  const up = await sb('tracker_entries?on_conflict=date', {
    method: 'POST', prefer: 'return=minimal,resolution=merge-duplicates',
    body: JSON.stringify({ date, calories: rows.length ? kcal : null, protein: rows.length ? protein : null }),
  });
  if (!up.ok) throw new Error(await up.text());
  return { calories: rows.length ? kcal : null, protein: rows.length ? protein : null, count: rows.length };
}

async function foodGoals() {
  try {
    const r = await sb('tracker_settings?key=in.(food_kcal_target,food_protein_target)&select=key,value');
    const rows = r.ok ? await r.json() : [];
    const g = Object.fromEntries(rows.map(x => [x.key, x.value]));
    return { kcal: parseInt(g.food_kcal_target, 10) || null, protein: parseInt(g.food_protein_target, 10) || null };
  } catch (e) { return { kcal: null, protein: null }; }
}

async function setSettingRow(key, value) {
  const r = await sb('tracker_settings?on_conflict=key', {
    method: 'POST', prefer: 'return=minimal,resolution=merge-duplicates',
    body: JSON.stringify({ key, value, updated_at: new Date().toISOString() }),
  });
  if (!r.ok) throw new Error(await r.text());
}

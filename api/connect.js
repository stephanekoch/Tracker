// One function for every "connect an account" step (Vercel Hobby allows 12 functions).
//   /api/connect?provider=google&step=start|callback
// The old paths (/api/google-health/auth, /callback)
// are rewritten here in vercel.json, so registered redirect URIs keep working.
import { getSetting, setSetting, APP_URL, londonDate } from './_lib/core.js';
import { runSync } from './_lib/run.js';

const GOOGLE_REDIRECT = `${APP_URL}/api/google-health/callback`;
const GOOGLE_SCOPES = [
  'https://www.googleapis.com/auth/googlehealth.activity_and_fitness.readonly',
  'https://www.googleapis.com/auth/googlehealth.health_metrics_and_measurements.readonly',
  'https://www.googleapis.com/auth/googlehealth.sleep.readonly',
  'https://www.googleapis.com/auth/googlehealth.nutrition.readonly',
];
const page = (t, b) => `<!doctype html><meta name=viewport content="width=device-width,initial-scale=1"><body style="font-family:-apple-system,Inter,sans-serif;padding:32px 20px;max-width:440px;margin:0 auto;color:#1a1a1a;line-height:1.5"><h2 style="margin:0 0 8px">${t}</h2>${b}<p><a href="/" style="display:inline-block;margin-top:12px;background:#c24a2e;color:#fff;text-decoration:none;padding:12px 18px;border-radius:12px;font-weight:600">Back to Tracker</a></p></body>`;

async function googleStart(req, res) {
  if (!process.env.GH_CLIENT_ID) return res.status(500).send(page('Not set up', '<p>GH_CLIENT_ID is not set in Vercel.</p>'));
  const p = new URLSearchParams({ client_id: process.env.GH_CLIENT_ID, redirect_uri: GOOGLE_REDIRECT, response_type: 'code',
    scope: GOOGLE_SCOPES.join(' '), access_type: 'offline', prompt: 'consent' });
  res.writeHead(302, { Location: 'https://accounts.google.com/o/oauth2/v2/auth?' + p.toString() }); res.end();
}
async function googleCallback(req, res) {
  const { code, error } = req.query;
  if (error) return res.status(400).send(page('Not connected', '<p>Google returned: ' + error + '</p>'));
  if (!code) return res.status(400).send(page('Not connected', '<p>No authorisation code received.</p>'));
  const r = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: GOOGLE_REDIRECT, client_id: process.env.GH_CLIENT_ID, client_secret: process.env.GH_CLIENT_SECRET }) });
  const tok = await r.json();
  if (!r.ok || !tok.refresh_token) return res.status(500).send(page('Not connected', '<p>Token exchange failed: ' + JSON.stringify(tok) + '</p>'));
  await setSetting('gh_refresh_token', tok.refresh_token);
  await setSetting('gh_status', 'connected');
  await setSetting('gh_connected_at', new Date().toISOString());
  await setSetting('gh_last_error', '');
  await setSetting('gh_access_token', ''); await setSetting('gh_access_exp', '0');
  try { await runSync([londonDate(-1), londonDate(0)], {}); } catch (e) {}
  return res.status(200).send(page('Google Health connected', '<p style="color:#555">Steps, sleep, bodyweight and gym sessions will now sync automatically.</p>'));
}
export default async function handler(req, res) {
  const { provider, step } = req.query || {};
  try {
    if (provider === 'google') return step === 'callback' ? googleCallback(req, res) : googleStart(req, res);
    return res.status(400).send(page('Unknown provider', '<p>Use provider=google.</p>'));
  } catch (e) {
    return res.status(500).send(page('Something went wrong', '<p>' + String(e.message || e) + '</p>'));
  }
}

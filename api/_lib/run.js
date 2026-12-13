// Runs the Google Health sync for a set of dates and records what happened.
import { applyAuto, setSetting } from './core.js';
import { googleDay } from './google.js';

export async function runSync(dates, { google = true, only = null, raw = null } = {}) {
  const result = { dates: {}, errors: {} };
  if (google) {
    for (const d of dates) {
      try {
        const patch = await googleDay(d, only, raw);
        result.dates[d] = { ...(result.dates[d] || {}), google: await applyAuto(d, patch) };
      } catch (e) {
        result.errors.google = e.message;
        if (e.code === 'not_connected' || e.code === 'reconnect') break;
      }
    }
    if (!result.errors.google) { await setSetting('gh_status', 'connected'); await setSetting('gh_last_sync', new Date().toISOString()); await setSetting('gh_last_error', ''); }
    else await setSetting('gh_last_error', result.errors.google.slice(0, 300));
  }
  return result;
}

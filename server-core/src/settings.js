import { withTransaction } from './db.js';
import { audit } from './admin.js';
import { badRequest } from './errors.js';
import { setRuleSettings } from './overview.js';

/**
 * Settings page: monitoring settings an admin can change in the panel (stored in monitoring.settings).
 *
 * Every setting has an environment variable that the code already reads (process.env, at the moment of use). A saved
 * value is written into process.env by refreshSettings(), so the server, the reports and the agents (via the
 * heartbeat) use it without restarts; a setting that is not saved falls back to the env file, then to the default.
 * refreshSettings() runs at start-up, every ~20 s and after a save, so every instance follows within seconds.
 */

export const SETTINGS = [
  { key: 'SCREENSHOTS_ENABLED', group: 'Screenshots', label: 'Take screenshots', type: 'bool', default: 'true',
    help: 'Off: assigned PCs stop taking screenshots from their next check-in. Live view is separate.' },
  { key: 'SCREENSHOT_INTERVAL_SECONDS', group: 'Screenshots', label: 'Screenshot every', type: 'int', unit: 'seconds', min: 60, max: 3600, default: '120',
    help: 'How often each PC takes one while someone is working. Screenshots are kept for 24 hours.' },
  { key: 'SCREENSHOT_MAX_WIDTH', group: 'Screenshots', label: 'Screenshot width', type: 'int', unit: 'pixels', min: 640, max: 3840, default: '1280',
    help: 'Larger screens are scaled down to this width. Bigger = sharper but more storage and upload.' },
  { key: 'SCREENSHOT_JPEG_QUALITY', group: 'Screenshots', label: 'Screenshot quality', type: 'int', unit: '%', min: 30, max: 95, default: '70',
    help: 'JPEG quality. 60–75 keeps text readable at a small file size.' },
  { key: 'IDLE_THRESHOLD_SECONDS', group: 'Activity', label: 'Idle after', type: 'int', unit: 'seconds', min: 30, max: 1800, default: '120',
    help: 'No keyboard or mouse input for this long counts as idle (and the whole gap is idle time).' },
  { key: 'LATE_AFTER', group: 'Work rules', label: 'Late after', type: 'time', default: '09:30',
    help: 'First activity after this time (IST) on a work day is a late start.' },
  { key: 'DAY_END', group: 'Work rules', label: 'Day ends at', type: 'time', default: '18:00',
    help: 'Last activity before this time (IST) on a work day is "left early".' },
  { key: 'PRODUCTIVITY_TARGET', group: 'Work rules', label: 'Productivity target', type: 'int', unit: '%', min: 1, max: 100, default: '70',
    help: 'Shown as the target line on the dashboard, People and Reports.' },
  { key: 'LOW_PRODUCTIVITY', group: 'Work rules', label: 'Low productivity below', type: 'int', unit: '%', min: 1, max: 100, default: '50',
    help: 'A day below this (with at least 30 min at work) raises an alert.' },
  { key: 'IDLE_ALERT_MINUTES', group: 'Work rules', label: 'Idle alert after', type: 'int', unit: 'minutes', min: 5, max: 480, default: '30',
    help: 'One idle stretch this long raises an alert.' },
  { key: 'LIVE_ENABLED', group: 'Live view', label: 'Allow live view', type: 'bool', default: 'true',
    help: 'Off: nobody can start a live view. The employee always sees a red banner while one runs.' },
  { key: 'LIVE_DAILY_CAP_MINUTES', group: 'Live view', label: 'Live view per day', type: 'int', unit: 'minutes', min: 0, max: 1440, default: '500',
    help: 'All live views together, per IST day (it limits video costs). A running view stops when it runs out.' },
  { key: 'LIVE_PREVIEW_ENABLED', group: 'Live view', label: 'Live cards on Devices', type: 'bool', default: 'true',
    help: 'Device cards show a small live picture (240p, about 2 frames a second) instead of the last screenshot. Separate from full live view.' },
  { key: 'LIVE_PREVIEW_DAILY_CAP_MINUTES', group: 'Live view', label: 'Live cards per admin per day', type: 'int', unit: 'minutes', min: 0, max: 1440, default: '480',
    help: 'Time each admin can keep the Devices page open with live cards, per IST day (counted once per page, not per card). Then cards show screenshots.' },
];
const BY_KEY = new Map(SETTINGS.map((s) => [s.key, s]));
const TIME_RE = /^([01]?\d|2[0-3]):([0-5]\d)$/;

let original = null;      // the env file's values, captured before the first override
let saved = new Map();    // key -> { value, updatedAt, updatedBy }
let loadedAt = 0;

function apply() {
  original ??= Object.fromEntries(SETTINGS.map((s) => [s.key, process.env[s.key]]));
  for (const s of SETTINGS) {
    const v = saved.get(s.key)?.value ?? original[s.key];
    if (v === undefined || v === '') delete process.env[s.key]; else process.env[s.key] = v;
  }
  const n = (k) => Number(process.env[k] ?? BY_KEY.get(k).default);
  setRuleSettings({ productivityTarget: n('PRODUCTIVITY_TARGET'), idleAlertMinutes: n('IDLE_ALERT_MINUTES'), lowProductivity: n('LOW_PRODUCTIVITY') });
}

/** Load the saved settings (at most every `maxAgeMs`) and apply them. Never throws: the previous values stay. */
export async function refreshSettings(pool, { maxAgeMs = 15000, force = false } = {}) {
  if (!force && Date.now() - loadedAt < maxAgeMs) return;
  loadedAt = Date.now();
  try {
    const { rows } = await pool.query('SELECT key, value, updated_at, updated_by FROM monitoring.settings');
    saved = new Map(rows.filter((r) => BY_KEY.has(r.key)).map((r) => [r.key, { value: r.value, updatedAt: r.updated_at, updatedBy: r.updated_by }]));
  } catch (err) {
    if (err.code !== '42P01') console.error('[settings] could not load', err.message); // 42P01: migration 011 not applied yet
  }
  apply();
}

/** Every setting with its current value and where it comes from (panel / env file / default). */
export async function listSettings(pool) {
  await refreshSettings(pool, { force: true });
  return SETTINGS.map((s) => {
    const p = saved.get(s.key);
    const env = original?.[s.key];
    return {
      ...s, value: p?.value ?? env ?? s.default, source: p ? 'panel' : env !== undefined && env !== '' ? 'env' : 'default',
      fallback: env !== undefined && env !== '' ? env : s.default, updatedAt: p?.updatedAt ?? null, updatedBy: p?.updatedBy ?? null,
    };
  });
}

function check(s, raw) {
  const v = String(raw ?? '').trim();
  if (s.type === 'bool') { if (v !== 'true' && v !== 'false') throw badRequest(`${s.label}: on or off`); return v; }
  if (s.type === 'time') {
    const m = TIME_RE.exec(v);
    if (!m) throw badRequest(`${s.label}: a time like 09:30`);
    return `${m[1].padStart(2, '0')}:${m[2]}`;
  }
  const n = Number(v);
  if (!Number.isInteger(n) || n < s.min || n > s.max) throw badRequest(`${s.label}: a whole number from ${s.min} to ${s.max}`);
  return String(n);
}

/**
 * Save changes { KEY: value | null } (null = back to the env file / default). Audited as one entry with every change.
 * Returns the number of settings that changed.
 */
export async function saveSettings(pool, changes, actor) {
  const current = new Map((await listSettings(pool)).map((s) => [s.key, s]));
  const done = [];
  await withTransaction(pool, async (db) => {
    for (const [key, raw] of Object.entries(changes ?? {})) {
      const s = BY_KEY.get(key);
      if (!s) throw badRequest(`Unknown setting ${key}`);
      const cur = current.get(key);
      if (raw === null) {
        if (cur.source !== 'panel') continue;
        await db.query('DELETE FROM monitoring.settings WHERE key = $1', [key]);
        done.push({ key, label: s.label, from: cur.value, to: cur.fallback, reset: true });
        continue;
      }
      const v = check(s, raw);
      if (v === cur.value && cur.source === 'panel') continue;
      if (v === cur.value) continue;
      await db.query(
        `INSERT INTO monitoring.settings (key, value, updated_at, updated_by) VALUES ($1, $2, NOW(), $3)
         ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW(), updated_by = EXCLUDED.updated_by`,
        [key, v, actor?.username ?? null]
      );
      done.push({ key, label: s.label, from: cur.value, to: v });
    }
    if (done.length) await audit(db, actor, 'settings_change', { targetType: 'settings', details: { changes: done } });
  });
  await refreshSettings(pool, { force: true });
  return done.length;
}

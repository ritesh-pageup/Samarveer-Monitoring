// Formatting for the panel. Times are always IST. Computed on the server and passed down as strings, so server
// and browser render the same text (no hydration differences).
export const STATUS_LABEL = {
  active: 'Working', idle: 'Idle', locked: 'Locked', logged_out: 'Logged out', sleep: 'Asleep',
  online: 'Online', offline: 'Offline', disabled: 'Disabled',
};
const TZ = 'Asia/Kolkata';

export const dur = (sec) => {
  const m = Math.round((sec || 0) / 60);
  return m < 60 ? `${m}m` : `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`;
};
/** 12m 28s style (live sessions). */
export const durSec = (sec) => {
  const s = Math.max(0, Math.round(sec || 0));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  return m < 60 ? `${m}m ${String(s % 60).padStart(2, '0')}s` : `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`;
};

export const fmtDateTime = (d) =>
  d ? new Date(d).toLocaleString('en-IN', { timeZone: TZ, dateStyle: 'medium', timeStyle: 'medium' }) : '—';
/** 14:32 */
export const fmtTime = (d) =>
  d ? new Date(d).toLocaleTimeString('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit' }) : '—';
/** 14:32:05 */
export const fmtTimeSec = (d) =>
  d ? new Date(d).toLocaleTimeString('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit', second: '2-digit' }) : '—';
/** 07 Dec 2026 */
export const fmtDate = (d) =>
  d ? new Date(d).toLocaleDateString('en-GB', { timeZone: TZ, day: '2-digit', month: 'short', year: 'numeric' }) : '—';
/** 07 Dec 14:32 */
export const fmtDayTime = (d) =>
  d ? `${new Date(d).toLocaleDateString('en-GB', { timeZone: TZ, day: '2-digit', month: 'short' })} ${fmtTime(d)}` : '—';
/** Mon, 07 Dec 2026 for a YYYY-MM-DD IST day */
export const fmtDayLabel = (day) =>
  new Date(`${day}T00:00:00Z`).toLocaleDateString('en-GB', { timeZone: 'UTC', weekday: 'short', day: '2-digit', month: 'short', year: 'numeric' });

/** "for 1h 05m" style elapsed time since a moment. */
export const since = (d, now = Date.now()) => (d ? dur(Math.max(0, (now - new Date(d).getTime()) / 1000)) : '—');

/** Just now · 4 min ago · 2 h ago · 05 Dec */
export function relTime(d, now = Date.now()) {
  if (!d) return 'Never';
  const s = Math.max(0, (now - new Date(d).getTime()) / 1000);
  if (s < 60) return 'Just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return new Date(d).toLocaleDateString('en-GB', { timeZone: TZ, day: '2-digit', month: 'short' });
}

export const initials = (name) => (name || '').split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0].toUpperCase()).join('') || '?';

export const STATUS_LABEL = {
  active: 'Working', idle: 'Idle', locked: 'Locked', logged_out: 'Logged out', sleep: 'Asleep',
  online: 'Online', offline: 'Offline', disabled: 'Disabled',
};

export const dur = (sec) => {
  const m = Math.round((sec || 0) / 60);
  return m < 60 ? `${m}m` : `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`;
};

export const fmtDateTime = (d) =>
  d ? new Date(d).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'medium' }) : '—';

export const fmtTime = (d) =>
  d ? new Date(d).toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit' }) : '—';

/** "for 1h 05m" style elapsed time since a moment. */
export const since = (d, now = Date.now()) => (d ? dur(Math.max(0, (now - new Date(d).getTime()) / 1000)) : '—');

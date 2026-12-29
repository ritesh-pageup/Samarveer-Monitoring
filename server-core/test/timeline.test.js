// Pure time-tracking rules (no database).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deriveIntervals, istDaysBetween, summarizeByDay } from '../src/timeline.js';

const ist = (hhmm, day = '2026-12-07') => new Date(`${day}T${hhmm}:00+05:30`);
const ev = (type, hhmm, data, day) => ({ type, at: ist(hhmm, day), data });
const mins = (sec) => Math.round(sec / 60);

test('a manual test day adds up exactly', () => {
  const events = [
    ev('session_start', '09:00', { windowsUser: 'PC\\asha' }),
    ev('idle', '10:00'), ev('active', '10:15'),            // 15 min away from the keyboard
    ev('lock', '13:00'), ev('unlock', '13:45'),            // 45 min lunch, locked
    ev('sleep', '17:00'), ev('resume', '17:30'),           // 30 min sleep
    ev('session_end', '18:30', { reason: 'shutdown' }),
  ];
  const iv = deriveIntervals({ startedAt: ist('09:00'), endAt: ist('18:30') }, events);
  assert.deepEqual(iv.map((i) => i.state), ['active', 'idle', 'active', 'locked', 'active', 'sleep', 'active']);
  const day = summarizeByDay(iv).get('2026-12-07');
  assert.deepEqual(
    { active: mins(day.active), idle: mins(day.idle), locked: mins(day.locked), sleep: mins(day.sleep), out: mins(day.logged_out) },
    { active: 8 * 60, idle: 15, locked: 45, sleep: 30, out: 0 },
  );
  assert.equal(day.firstActive.getTime(), ist('09:00').getTime());
  assert.equal(day.lastActive.getTime(), ist('18:30').getTime());
});

test('boot to the logon screen counts as logged out until logon', () => {
  const iv = deriveIntervals({ startedAt: ist('08:50'), endAt: ist('09:30') }, [
    ev('session_start', '08:50', { windowsUser: null }), ev('logon', '09:00'),
  ]);
  assert.deepEqual(iv.map((i) => [i.state, mins((i.end - i.start) / 1000)]), [['logged_out', 10], ['active', 30]]);
});

test('idle/active right at a lock are ignored (Win+L is a key press); resume restores locked', () => {
  const at = (hhmmss) => new Date(`2026-12-07T${hhmmss}+05:30`);
  const iv = deriveIntervals({ startedAt: ist('09:00'), endAt: ist('12:00') }, [
    { type: 'lock', at: at('10:00:00') }, { type: 'active', at: at('10:00:01') }, { type: 'idle', at: at('10:00:40') },
    ev('sleep', '10:30'), ev('resume', '11:00'), ev('unlock', '11:10'),
  ]);
  assert.deepEqual(iv.map((i) => i.state), ['active', 'locked', 'sleep', 'locked', 'active']);
});

test('idle/active long after a lock or sign-out = the unlock / sign-in was missed: the person is back', () => {
  // Seen in production: sign-out at 19:59, Fast Startup "shut down", resume next morning, sign-in never reported,
  // then idle/active all morning (which the agent only sends from a signed-in, unlocked desktop).
  const iv = deriveIntervals({ startedAt: ist('19:00', '2026-12-26'), endAt: ist('11:40', '2026-12-28') }, [
    ev('logoff', '19:59', null, '2026-12-26'),
    ev('resume', '10:08', null, '2026-12-28'),
    ev('idle', '10:24', null, '2026-12-28'), ev('active', '11:00', null, '2026-12-28'), ev('idle', '11:12', null, '2026-12-28'),
  ]);
  assert.deepEqual(iv.map((i) => i.state), ['active', 'logged_out', 'idle', 'active', 'idle']);
  assert.equal(iv[2].start.getTime(), ist('10:24', '2026-12-28').getTime(), 'back from the first idle/active event');
  // A missed unlock: locked at 13:00, active again at 13:45 without an unlock.
  const lk = deriveIntervals({ startedAt: ist('09:00'), endAt: ist('14:00') }, [ev('lock', '13:00'), ev('active', '13:45')]);
  assert.deepEqual(lk.map((i) => [i.state, mins((i.end - i.start) / 1000)]), [['active', 240], ['locked', 45], ['active', 15]]);
});

test('resume after sleeping while idle comes back active (agent restarts idle detection)', () => {
  const iv = deriveIntervals({ startedAt: ist('09:00'), endAt: ist('11:00') }, [
    ev('idle', '09:30'), ev('sleep', '10:00'), ev('resume', '10:30'),
  ]);
  assert.deepEqual(iv.map((i) => i.state), ['active', 'idle', 'sleep', 'active']);
});

test('events are sorted and clamped to the session window; repeats merge', () => {
  const iv = deriveIntervals({ startedAt: ist('09:00'), endAt: ist('10:00') }, [
    ev('active', '09:40'), ev('idle', '09:20'), ev('idle', '09:25'), ev('lock', '08:00'),
  ]);
  // lock before start is clamped to 09:00, so the session starts locked; the idle 20 min later means the unlock was
  // missed (idle/active only come from an unlocked desktop), the repeated idle merges, then active.
  assert.deepEqual(iv.map((i) => i.state), ['locked', 'idle', 'active']);
  assert.equal(deriveIntervals({ startedAt: ist('10:00'), endAt: ist('09:00') }, []).length, 0);
});

test('a session across midnight is split between IST days', () => {
  const iv = deriveIntervals({ startedAt: ist('22:00'), endAt: ist('02:00', '2026-12-08') }, []);
  const days = summarizeByDay(iv);
  assert.equal(mins(days.get('2026-12-07').active), 120);
  assert.equal(mins(days.get('2026-12-08').active), 120);
  assert.deepEqual(istDaysBetween(ist('22:00'), ist('00:00', '2026-12-08')), ['2026-12-07']);
});

test('idle back-dated to the session start is not undone by session_start (same timestamp, any order)', () => {
  for (const events of [
    [ev('idle', '09:00', { thresholdSeconds: 120 }), ev('session_start', '09:00', { windowsUser: 'PC\\asha' })],
    [ev('session_start', '09:00', { windowsUser: 'PC\\asha' }), ev('idle', '09:00')],
  ]) {
    const iv = deriveIntervals({ startedAt: ist('09:00'), endAt: ist('09:30') }, events);
    assert.deepEqual(iv.map((i) => [i.state, mins((i.end - i.start) / 1000)]), [['idle', 30]]);
  }
  // a late duplicate session_start doesn't reset state either
  const iv = deriveIntervals({ startedAt: ist('09:00'), endAt: ist('10:00') }, [
    ev('session_start', '09:00', {}), ev('lock', '09:10'), ev('session_start', '09:20', {}),
  ]);
  assert.deepEqual(iv.map((i) => i.state), ['active', 'locked']);
});

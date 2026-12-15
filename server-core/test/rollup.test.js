// Time-tracking rollups against Postgres (scratch *_test database, see helpers.js).
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import * as core from '../src/index.js';
import { assignedEarlier, dbNowMs, setupDb } from './helpers.js';

let admin, pool, empA, empB, deviceId;
before(async () => {
  ({ admin, pool, empA, empB } = await setupDb());
  ({ deviceId } = await core.registerDevice(pool, { machineGuid: 'guid-tt', machineName: 'PC-TT', employeeId: empA }));
  await assignedEarlier(pool, deviceId, 3650); // the tests use fixed days (DAY): the PC must be assigned long before them
});
after(async () => { await pool.end(); await admin.end(); });

const DAY = '2026-12-07';
const ist = (hhmm, day = DAY) => `${day}T${hhmm}:00+05:30`;
const ev = (sessionId, type, hhmm, data, day) => ({ eventId: crypto.randomUUID(), type, sessionId, at: ist(hhmm, day), data });
const apply = (events) => core.applyEvents(pool, deviceId, core.parseEventBatch({ events }));
const drain = async () => {
  for (let i = 0; i < 20; i += 1) if ((await core.runRollups(pool)) === 0) return;
  throw new Error('rollups never settled (dirty_at not cleared)');
};
const summary = async (day = DAY) => (await pool.query(
  'SELECT * FROM monitoring.daily_summary WHERE device_id = $1 AND day = $2', [deviceId, day])).rows;

test('two sessions in one day: totals, session count, first/last at the desk', async () => {
  const s1 = crypto.randomUUID();
  const s2 = crypto.randomUUID();
  await apply([
    ev(s1, 'session_start', '09:00', { windowsUser: 'PC\\asha' }),
    ev(s1, 'idle', '10:00'), ev(s1, 'active', '10:20'),
    ev(s1, 'session_end', '12:00', { reason: 'shutdown' }),
    ev(s2, 'session_start', '13:00', { windowsUser: 'PC\\asha' }),
    ev(s2, 'lock', '14:00'), ev(s2, 'unlock', '14:30'),
    ev(s2, 'session_end', '18:00', { reason: 'shutdown' }),
  ]);
  await drain();
  const [row] = await summary();
  assert.equal(row.employee_id, empA);
  assert.equal(row.session_count, 2);
  assert.equal(row.active_seconds, (60 + 100 + 60 + 210) * 60);
  assert.equal(row.idle_seconds, 20 * 60);
  assert.equal(row.locked_seconds, 30 * 60);
  assert.equal(row.working_seconds, row.active_seconds + row.idle_seconds);
  assert.equal(Number(row.productivity), Number((row.active_seconds * 100 / row.working_seconds).toFixed(2))); // 430/450 = 95.56
  assert.equal(row.first_active_at.toISOString(), new Date(ist('09:00')).toISOString());
  assert.equal(row.last_active_at.toISOString(), new Date(ist('18:00')).toISOString());
  const dirty = await pool.query('SELECT COUNT(*)::int AS n FROM monitoring.sessions WHERE dirty_at IS NOT NULL');
  assert.equal(dirty.rows[0].n, 0);
});

test('late events (offline outbox) correct an already-rolled-up day', async () => {
  const s = crypto.randomUUID();
  await apply([ev(s, 'session_start', '09:00', {}, '2026-12-08'), ev(s, 'session_end', '11:00', { reason: 'shutdown' }, '2026-12-08')]);
  await drain();
  assert.equal((await summary('2026-12-08'))[0].active_seconds, 2 * 3600);
  await apply([ev(s, 'idle', '10:00', null, '2026-12-08'), ev(s, 'active', '10:30', null, '2026-12-08')]);
  await drain();
  const [row] = await summary('2026-12-08');
  assert.equal(row.active_seconds, 90 * 60);
  assert.equal(row.idle_seconds, 30 * 60);
});

test('power cut: the unclean session ends at its last event, next session counted separately', async () => {
  const s1 = crypto.randomUUID();
  const s2 = crypto.randomUUID();
  await apply([ev(s1, 'session_start', '09:00', {}, '2026-12-09'), ev(s1, 'lock', '11:00', null, '2026-12-09')]);
  await apply([ev(s2, 'session_start', '12:00', { previousSessionUnclean: true }, '2026-12-09'),
    ev(s2, 'session_end', '13:00', { reason: 'shutdown' }, '2026-12-09')]);
  await drain();
  const [row] = await summary('2026-12-09');
  assert.equal(row.active_seconds, 3 * 3600); // 09-11 + 12-13; nothing counted after the last event of s1
  assert.equal(row.locked_seconds, 0);
  assert.equal(row.session_count, 2);
});

test('an open session of an online device grows to now; time is attributed to who was mapped at the time', async () => {
  await core.registerDevice(pool, { machineGuid: 'guid-tt', machineName: 'PC-TT', employeeId: empB });
  const s = crypto.randomUUID();
  const start = new Date((await dbNowMs(pool)) - 30 * 60000).toISOString();
  await core.applyEvents(pool, deviceId, core.parseEventBatch({ events: [
    { eventId: crypto.randomUUID(), type: 'session_start', sessionId: s, at: start, data: {} }] }));
  await core.recordHeartbeat(pool, deviceId, {});
  await drain();
  const today = core.todayIst();
  // The device was re-mapped to B just now, so the past 30 minutes of this session still belong to A.
  const secs = async (emp) => Number((await pool.query(
    `SELECT COALESCE(SUM(EXTRACT(EPOCH FROM ended_at - started_at)), 0) AS s FROM monitoring.status_intervals
      WHERE session_id = $1 AND employee_id = $2 AND state = 'active'`, [s, emp])).rows[0].s);
  const forA = Math.round(await secs(empA));
  const forB = Math.round(await secs(empB));
  assert.ok(forA >= 29 * 60 && forA <= 31 * 60, `expected ~30 min for A, got ${forA}s`);
  assert.ok(forB < 60, `B was mapped only seconds ago, got ${forB}s`);
  assert.equal(await core.touchOpenSessions(pool), 1);
  await drain();
  const iv = await core.dayIntervals(pool, { day: today, deviceIds: [deviceId] });
  assert.ok(iv.length >= 1 && iv[0].employee_id === empA);
});

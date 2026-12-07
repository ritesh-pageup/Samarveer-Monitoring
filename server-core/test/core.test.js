// Integration test against a real Postgres (docker-compose.dev.yml). Requires TEST_DATABASE_URL.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import * as core from '../src/index.js';
import { setupDb } from './helpers.js';

let admin, pool, empA, empB, inactive;

before(async () => {
  ({ admin, pool, empA, empB, inactive } = await setupDb());
});
after(async () => { await pool.end(); await admin.end(); });

const reg = (over = {}) => core.registerDevice(pool, {
  machineGuid: 'guid-1', machineName: 'PC-ACCOUNTS-01', osVersion: 'Windows 11 Pro 24H2',
  agentVersion: '0.1.0', windowsUser: 'SAMARVEER\\asha', employeeId: empA, ...over,
});
const ev = (type, sessionId, at, data) => ({ eventId: crypto.randomUUID(), type, sessionId, at, data });

test('enrollment key is checked', () => {
  assert.doesNotThrow(() => core.checkEnrollmentKey('k1', 'k1'));
  assert.throws(() => core.checkEnrollmentKey('nope', 'k1'), { statusCode: 401 });
  assert.throws(() => core.checkEnrollmentKey('k1', ''), /not configured/);
});

test('register creates device, assignment and a working token', async () => {
  const r = await reg();
  assert.equal(r.created, true);
  assert.equal(r.employee.employeeNo, 'EMP001');
  assert.equal(r.employee.designation, 'Accountant');
  const dev = await core.authenticateDevice(pool, `Bearer ${r.deviceToken}`);
  assert.equal(dev.id, r.deviceId);
  await assert.rejects(core.authenticateDevice(pool, 'Bearer wrong'), { statusCode: 401 });
});

test('re-register same machine rotates token and remaps employee', async () => {
  const first = await reg();
  const second = await reg({ employeeId: empB });
  assert.equal(second.deviceId, first.deviceId);
  assert.equal(second.created, false);
  await assert.rejects(core.authenticateDevice(pool, `Bearer ${first.deviceToken}`), { statusCode: 401 });
  const { rows } = await pool.query(
    `SELECT employee_id, valid_to FROM monitoring.device_assignments WHERE device_id=$1 ORDER BY valid_from`, [first.deviceId]);
  assert.equal(rows.filter((x) => x.valid_to === null).length, 1);
  assert.equal(rows.at(-1).employee_id, empB);
});

test('register rejects unknown / inactive employees and bad input', async () => {
  await assert.rejects(reg({ machineGuid: 'g2', employeeId: crypto.randomUUID() }), { statusCode: 404 });
  await assert.rejects(reg({ machineGuid: 'g3', employeeId: inactive }), { statusCode: 400 });
  await assert.rejects(reg({ machineGuid: 'g4', employeeId: 'not-a-uuid' }), { statusCode: 400 });
  await assert.rejects(reg({ machineGuid: '' }), { statusCode: 400 });
});

test('event batch validation', () => {
  const s = crypto.randomUUID();
  assert.throws(() => core.parseEventBatch({}), { statusCode: 400 });
  assert.throws(() => core.parseEventBatch({ events: [ev('hack', s, new Date().toISOString())] }), /not supported/);
  assert.throws(() => core.parseEventBatch({ events: [ev('lock', s, 'yesterday')] }), /ISO-8601/);
  assert.throws(() => core.parseEventBatch({ events: Array.from({ length: 101 }, () => ev('lock', s, new Date().toISOString())) }), /cannot exceed/);
  assert.equal(core.parseEventBatch({ events: [ev('lock', s, new Date().toISOString())] }).length, 1);
});

test('events are idempotent and maintain sessions, including unclean shutdown', async () => {
  const { deviceId } = await reg({ machineGuid: 'guid-ev', machineName: 'PC-EV' });
  const s1 = crypto.randomUUID();
  const s2 = crypto.randomUUID();
  const batch1 = core.parseEventBatch({ events: [
    ev('session_start', s1, '2026-12-04T03:30:00Z', { bootTime: '2026-12-04T03:29:10Z' }),
    ev('lock', s1, '2026-12-04T06:00:00Z'),
  ] });
  assert.deepEqual(await core.applyEvents(pool, deviceId, batch1), { inserted: 2, duplicates: 0 });
  assert.deepEqual(await core.applyEvents(pool, deviceId, batch1), { inserted: 0, duplicates: 2 });

  // Power cut: s1 never ends; next boot starts s2 -> s1 closed as unclean at its last event.
  await core.applyEvents(pool, deviceId, core.parseEventBatch({ events: [
    ev('session_start', s2, '2026-12-04T08:00:00Z', { previousSessionUnclean: true }),
  ] }));
  let s = (await pool.query('SELECT * FROM monitoring.sessions WHERE id=$1', [s1])).rows[0];
  assert.equal(s.end_reason, 'unclean');
  assert.equal(s.ended_at.toISOString(), '2026-12-04T06:00:00.000Z');

  await core.applyEvents(pool, deviceId, core.parseEventBatch({ events: [
    ev('session_end', s2, '2026-12-04T13:00:00Z', { reason: 'shutdown' }),
  ] }));
  s = (await pool.query('SELECT * FROM monitoring.sessions WHERE id=$1', [s2])).rows[0];
  assert.equal(s.end_reason, 'shutdown');
  assert.equal(s.boot_time, null);

  // Out-of-order: an event for a session whose start hasn't arrived creates the session.
  const s3 = crypto.randomUUID();
  await core.applyEvents(pool, deviceId, core.parseEventBatch({ events: [ev('unlock', s3, '2026-12-05T04:00:00Z')] }));
  await core.applyEvents(pool, deviceId, core.parseEventBatch({ events: [ev('session_start', s3, '2026-12-05T03:00:00Z')] }));
  s = (await pool.query('SELECT * FROM monitoring.sessions WHERE id=$1', [s3])).rows[0];
  assert.equal(s.started_at.toISOString(), '2026-12-05T03:00:00.000Z');
});

test('heartbeat, offline sweep, alert and recovery', async () => {
  const { deviceId } = await reg({ machineGuid: 'guid-hb', machineName: 'PC-HB' });
  await pool.query(`UPDATE monitoring.devices SET last_seen = NOW() - interval '2 minutes' WHERE id=$1`, [deviceId]);
  const gone = await core.sweepOfflineDevices(pool);
  assert.ok(gone.some((g) => g.device_id === deviceId));
  assert.equal((await core.sweepOfflineDevices(pool)).filter((g) => g.device_id === deviceId).length, 0, 'one alert only');
  let open = await core.listAlerts(pool, { openOnly: true });
  assert.ok(open.some((a) => a.machine_name === 'PC-HB'));

  await core.recordHeartbeat(pool, deviceId, { windowsUser: 'SAMARVEER\\ravi' });
  open = await core.listAlerts(pool, { openOnly: true });
  assert.ok(!open.some((a) => a.machine_name === 'PC-HB'), 'alert resolved on heartbeat');
  const dev = (await core.listDevices(pool)).find((d) => d.id === deviceId);
  assert.equal(dev.status, 'online');
  assert.equal(dev.windows_user, 'SAMARVEER\\ravi');

  // Clean stop: offline immediately, and the sweeper raises no alert.
  await core.recordHeartbeat(pool, deviceId, { state: 'stopping' });
  await pool.query(`UPDATE monitoring.devices SET last_seen = NOW() - interval '2 minutes' WHERE id=$1`, [deviceId]);
  assert.equal((await core.sweepOfflineDevices(pool)).filter((g) => g.device_id === deviceId).length, 0);
  assert.equal((await core.listDevices(pool)).find((d) => d.id === deviceId).status, 'offline');
});

test('clean session_end on the latest session goes offline without an alert', async () => {
  const { deviceId } = await reg({ machineGuid: 'guid-clean', machineName: 'PC-CLEAN' });
  const s1 = crypto.randomUUID();
  await core.applyEvents(pool, deviceId, core.parseEventBatch({ events: [ev('session_start', s1, '2026-12-06T03:00:00Z')] }));
  // stopping heartbeat lost; sweeper already alerted before session_end was consumed
  await pool.query(`UPDATE monitoring.devices SET last_seen = NOW() - interval '2 minutes' WHERE id=$1`, [deviceId]);
  await core.sweepOfflineDevices(pool);
  await core.applyEvents(pool, deviceId, core.parseEventBatch({ events: [ev('session_end', s1, '2026-12-06T13:00:00Z', { reason: 'shutdown' })] }));
  const open = await core.listAlerts(pool, { openOnly: true });
  assert.ok(!open.some((a) => a.machine_name === 'PC-CLEAN'));
  // A late session_end of an OLDER session must not flip a newer, running session offline.
  const s2 = crypto.randomUUID();
  const s0 = crypto.randomUUID();
  await core.applyEvents(pool, deviceId, core.parseEventBatch({ events: [ev('session_start', s2, '2026-12-07T03:00:00Z')] }));
  await core.recordHeartbeat(pool, deviceId, {});
  await core.applyEvents(pool, deviceId, core.parseEventBatch({ events: [
    ev('session_start', s0, '2026-12-05T03:00:00Z'), ev('session_end', s0, '2026-12-05T13:00:00Z', { reason: 'shutdown' })] }));
  assert.equal((await core.listDevices(pool)).find((d) => d.id === deviceId).status, 'online');
});

test('queue message handler drops malformed and unknown-device messages', async () => {
  assert.equal((await core.handleQueueMessage(pool, JSON.stringify({ hello: 1 }))).dropped, true);
  const r = await core.handleQueueMessage(pool, JSON.stringify({ v: 1, deviceId: crypto.randomUUID(),
    events: [ev('lock', crypto.randomUUID(), new Date().toISOString())] }));
  assert.equal(r.dropped, true);
});

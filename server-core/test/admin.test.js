// Phase 4: admin operations, audit, live status and dashboard (scratch *_test database).
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import * as core from '../src/index.js';
import { assignedEarlier, dbNowMs, setupDb } from './helpers.js';

let admin, pool, empA, empB, inactive;
const actor = { employeeId: null, username: 'hrms_admin', ip: '127.0.0.1' };
let nowMs;
before(async () => { ({ admin, pool, empA, empB, inactive } = await setupDb()); nowMs = await dbNowMs(pool); });
after(async () => { await pool.end(); await admin.end(); });

const drain = async () => { for (let i = 0; i < 20; i += 1) if ((await core.runRollups(pool)) === 0) return; throw new Error('rollups never settled'); };
const minsAgo = (m) => new Date(nowMs - m * 60000).toISOString();
const ev = (sessionId, type, at, data) => ({ eventId: crypto.randomUUID(), type, sessionId, at, data });

test('attribute() splits an interval at a re-mapping moment', () => {
  const t = (h) => new Date(`2026-12-07T${h}:00Z`);
  const out = core.attribute([{ state: 'active', start: t('09:00'), end: t('11:00') }], [
    { employee_id: 'A', valid_from: t('08:00') }, { employee_id: 'B', valid_from: t('10:00') },
  ]);
  assert.deepEqual(out.map((i) => [i.employeeId, i.start.toISOString().slice(11, 16), i.end.toISOString().slice(11, 16)]),
    [['A', '09:00', '10:00'], ['B', '10:00', '11:00']]);
  assert.equal(core.attribute([{ state: 'idle', start: t('09:00'), end: t('10:00') }], [])[0].employeeId, null);
  // No cut where the employee doesn't change (a re-map to the same person)
  assert.equal(core.attribute([{ state: 'active', start: t('10:00'), end: t('11:00') }], [
    { employee_id: 'A', valid_from: t('10:00'), valid_to: t('10:30') }, { employee_id: 'A', valid_from: t('10:30') },
  ]).length, 1);
  // Time before the first assignment (PC installed, not yet assigned by an admin) is nobody's
  assert.deepEqual(core.attribute([{ state: 'active', start: t('09:00'), end: t('11:00') }], [
    { employee_id: 'A', valid_from: t('10:00') },
  ]).map((i) => [i.employeeId, i.start.toISOString().slice(11, 16)]), [[null, '09:00'], ['A', '10:00']]);
});

test('unassigned PC: installs without an employee, status only, admin assigns, re-install keeps it', async () => {
  const reg = await core.registerDevice(pool, { machineGuid: 'g-un', machineName: 'PC-UN', osVersion: 'Windows 10' });
  assert.equal(reg.employee, null, 'a new PC starts unassigned');
  let dev = await core.authenticateDevice(pool, `Bearer ${reg.deviceToken}`);
  assert.equal(dev.assigned, false);

  // Activity before assignment: recorded for the device, counted for nobody
  const s = crypto.randomUUID();
  await core.applyEvents(pool, reg.deviceId, core.parseEventBatch({ events: [ev(s, 'session_start', minsAgo(30), {})] }));
  await core.recordHeartbeat(pool, reg.deviceId, {});
  await drain();
  const before = await pool.query('SELECT COUNT(*)::int n FROM monitoring.daily_summary WHERE device_id = $1', [reg.deviceId]);
  assert.equal(before.rows[0].n, 0, 'no daily totals for an unassigned PC');
  const ivs = await pool.query('SELECT COUNT(*)::int n FROM monitoring.status_intervals WHERE device_id = $1 AND employee_id IS NULL', [reg.deviceId]);
  assert.ok(ivs.rows[0].n > 0, 'its activity is kept as unassigned intervals');

  // The admin assigns it in the panel
  assert.equal((await core.reassignDevice(pool, reg.deviceId, empA, actor)).changed, true);
  dev = await core.authenticateDevice(pool, `Bearer ${reg.deviceToken}`);
  assert.equal(dev.assigned, true);

  // Re-install / upgrade (registers again without an employee): the admin's assignment stays
  const again = await core.registerDevice(pool, { machineGuid: 'g-un', machineName: 'PC-UN' });
  assert.equal(again.deviceId, reg.deviceId);
  assert.equal(again.employee.id, empA);
  const open = await pool.query('SELECT employee_id FROM monitoring.device_assignments WHERE device_id = $1', [reg.deviceId]);
  assert.deepEqual(open.rows.map((r) => r.employee_id), [empA], 'still exactly one assignment, the admin\'s');

  // From the assignment on, time counts for the employee; earlier time stays unassigned
  await drain();
  const after = await pool.query(
    `SELECT COUNT(*) FILTER (WHERE employee_id IS NULL)::int AS unassigned, COUNT(*) FILTER (WHERE employee_id = $2)::int AS mine
       FROM monitoring.status_intervals WHERE device_id = $1`, [reg.deviceId, empA]);
  assert.ok(after.rows[0].unassigned > 0 && after.rows[0].mine > 0);
});

test('re-assign mid-session: audit row, new mapping, time split between employees', async () => {
  const { deviceId } = await core.registerDevice(pool, { machineGuid: 'g-adm', machineName: 'PC-ADM', employeeId: empA });
  await assignedEarlier(pool, deviceId);
  const s = crypto.randomUUID();
  await core.applyEvents(pool, deviceId, core.parseEventBatch({ events: [ev(s, 'session_start', minsAgo(60), {})] }));
  await core.recordHeartbeat(pool, deviceId, {});
  await drain();

  await assert.rejects(core.reassignDevice(pool, deviceId, inactive, actor), { statusCode: 400 });
  await assert.rejects(core.reassignDevice(pool, deviceId, crypto.randomUUID(), actor), { statusCode: 404 });
  await assert.rejects(core.reassignDevice(pool, 'nope', empB, actor), { statusCode: 400 });
  assert.deepEqual(await core.reassignDevice(pool, deviceId, empB, actor), { changed: true });
  assert.deepEqual(await core.reassignDevice(pool, deviceId, empB, actor), { changed: false });
  await core.recordHeartbeat(pool, deviceId, {});
  await drain();

  const day = core.todayIst();
  const byEmp = Object.fromEntries((await core.dailySummary(pool, { day })).filter((r) => r.device_id === deviceId)
    .map((r) => [r.employee_id, r.active_seconds]));
  assert.ok(byEmp[empA] >= 59 * 60 && byEmp[empA] <= 61 * 60, `A ~60 min, got ${byEmp[empA]}`);
  assert.ok(empB in byEmp, 'time after re-mapping belongs to B');

  const [entry] = await core.listAudit(pool, { limit: 1 });
  assert.equal(entry.action, 'device_reassign');
  assert.equal(entry.actor_username, 'hrms_admin');
  assert.equal(entry.details.to, 'Ravi Kumar');
  assert.equal(entry.machine_name, 'PC-ADM');
});

test('disable locks the device out (token and re-registration); enable lets it back', async () => {
  const r = await core.registerDevice(pool, { machineGuid: 'g-dis', machineName: 'PC-DIS', employeeId: empA });
  assert.deepEqual(await core.setDeviceDisabled(pool, r.deviceId, true, actor), { changed: true });
  assert.deepEqual(await core.setDeviceDisabled(pool, r.deviceId, true, actor), { changed: false });
  await assert.rejects(core.authenticateDevice(pool, `Bearer ${r.deviceToken}`), { statusCode: 401 });
  await assert.rejects(core.registerDevice(pool, { machineGuid: 'g-dis', machineName: 'PC-DIS', employeeId: empA }), { statusCode: 401 });
  assert.ok(!(await core.liveStatus(pool)).some((d) => d.device_id === r.deviceId), 'disabled devices are not in live status');

  await core.setDeviceDisabled(pool, r.deviceId, false, actor);
  const again = await core.registerDevice(pool, { machineGuid: 'g-dis', machineName: 'PC-DIS', employeeId: empA });
  await core.authenticateDevice(pool, `Bearer ${again.deviceToken}`);
  const actions = (await core.listAudit(pool, { limit: 5 })).map((a) => a.action);
  assert.deepEqual(actions.slice(0, 2), ['device_enable', 'device_disable']);
});

test('acknowledge an alert once', async () => {
  const { deviceId } = await core.registerDevice(pool, { machineGuid: 'g-alert', machineName: 'PC-ALERT', employeeId: empA });
  await pool.query(`UPDATE monitoring.devices SET last_seen = NOW() - interval '5 minutes' WHERE id = $1`, [deviceId]);
  await core.sweepOfflineDevices(pool);
  const alert = (await core.listAlerts(pool, { openOnly: true })).find((a) => a.machine_name === 'PC-ALERT');
  assert.deepEqual(await core.acknowledgeAlert(pool, alert.id, actor), { changed: true });
  assert.deepEqual(await core.acknowledgeAlert(pool, alert.id, actor), { changed: false });
});

test('live status + dashboard aggregation by designation', async () => {
  const { deviceId } = await core.registerDevice(pool, { machineGuid: 'g-live', machineName: 'PC-LIVE', employeeId: empB });
  await assignedEarlier(pool, deviceId);
  const s = crypto.randomUUID();
  const idleAt = minsAgo(10);
  await core.applyEvents(pool, deviceId, core.parseEventBatch({ events: [
    ev(s, 'session_start', minsAgo(30), {}), ev(s, 'idle', idleAt),
  ] }));
  await core.recordHeartbeat(pool, deviceId, {});
  await drain();
  const live = await core.liveStatus(pool);
  const me = live.find((d) => d.device_id === deviceId);
  assert.equal(me.status, 'idle');
  assert.equal(me.department, 'Accountant');
  assert.equal(new Date(me.since).toISOString(), new Date(idleAt).toISOString());
  assert.equal(live.find((d) => d.machine_name === 'PC-ALERT').status, 'offline');

  const dash = core.buildDashboard(live, await core.dailySummary(pool, { day: core.todayIst() }));
  assert.equal(dash.totals.devices, live.length);
  assert.equal(dash.totals.online + dash.totals.offline, dash.totals.devices);
  assert.equal(dash.totals.working, dash.totals.active + dash.totals.idle);
  assert.ok(dash.totals.idle >= 1);
  assert.deepEqual(dash.departments.map((d) => d.name), ['Accountant']);
  assert.ok(dash.totals.productivity > 0 && dash.totals.productivity <= 100);
});

test('live status: a sleep right after sign-out is "shutdown" (Fast Startup), a signed-in sleep stays "sleep"', async () => {
  const mk = async (guid, events) => {
    const { deviceId } = await core.registerDevice(pool, { machineGuid: guid, machineName: guid, employeeId: empA });
    await assignedEarlier(pool, deviceId);
    const s = crypto.randomUUID();
    await core.applyEvents(pool, deviceId, core.parseEventBatch({ events: events.map(([t, at]) => ev(s, t, at)) }));
    await core.recordHeartbeat(pool, deviceId, {});
    return deviceId;
  };
  const off = await mk('g-fs-off', [['session_start', minsAgo(30)], ['logoff', minsAgo(2)], ['sleep', minsAgo(1.99)]]);
  const nap = await mk('g-fs-nap', [['session_start', minsAgo(30)], ['sleep', minsAgo(2)]]);
  const late = await mk('g-fs-late', [['session_start', minsAgo(30)], ['logoff', minsAgo(10)], ['sleep', minsAgo(2)]]);
  await drain();
  const live = await core.liveStatus(pool);
  const st = (id) => live.find((d) => d.device_id === id).status;
  assert.equal(st(off), 'shutdown');
  assert.equal(st(nap), 'sleep');
  assert.equal(st(late), 'sleep', 'signed out long before: an ordinary sleep at the logon screen');
  const dash = core.buildDashboard(live.filter((d) => [off, nap].includes(d.device_id)), []);
  assert.equal(dash.totals.offline, 1, 'shutting down counts as offline');
  assert.equal(dash.totals.asleep, 1);
});

test('buildDashboard is pure and handles no data', () => {
  const d = core.buildDashboard([], []);
  assert.equal(d.totals.devices, 0);
  assert.equal(d.totals.productivity, null);
  const one = core.buildDashboard(
    [{ device_id: 'x', employee_id: 'e', department: null, status: 'locked' }],
    [{ designation: null, active_seconds: 60, idle_seconds: 60, break_seconds: 30, working_seconds: 120 }],
  );
  assert.equal(one.departments[0].name, 'No designation');
  assert.equal(one.totals.onBreak, 1);
  assert.equal(one.totals.productivity, 50);
});

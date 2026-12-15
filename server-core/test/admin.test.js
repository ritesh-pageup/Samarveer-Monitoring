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
  // check in again after the rebuild: a slow run must not let the PCs go offline (45 s) before liveStatus()
  for (const id of [off, nap, late]) await core.recordHeartbeat(pool, id, {});
  const live = await core.liveStatus(pool);
  const st = (id) => live.find((d) => d.device_id === id).status;
  assert.equal(st(off), 'shutdown');
  assert.equal(st(nap), 'sleep');
  assert.equal(st(late), 'sleep', 'signed out long before: an ordinary sleep at the logon screen');
  const dash = core.buildDashboard(live.filter((d) => [off, nap].includes(d.device_id)), []);
  assert.equal(dash.totals.offline, 1, 'shutting down counts as offline');
  assert.equal(dash.totals.asleep, 1);
});

test('dashboardOverview: employees with a PC, live group, timeline, departments, devices and worked-out alerts', async () => {
  // its own employee (others have PCs from earlier tests; an employee's "most present" PC decides their group)
  const empC = (await admin.query(
    `INSERT INTO employees (name, employee_no, is_active, designation_id)
     SELECT 'Dash Test', 'EMP900', true, designation_id FROM employees WHERE id = $1 RETURNING id`, [empB])).rows[0].id;
  const { deviceId } = await core.registerDevice(pool, { machineGuid: 'g-ov', machineName: 'PC-OV', employeeId: empC, agentVersion: '0.4.0' });
  await assignedEarlier(pool, deviceId);
  await core.registerDevice(pool, { machineGuid: 'g-ov-new', machineName: 'PC-OV-NEW', agentVersion: '0.5.1' }); // unassigned, newest agent
  const s = crypto.randomUUID();
  await core.applyEvents(pool, deviceId, core.parseEventBatch({ events: [
    ev(s, 'session_start', minsAgo(90), {}), ev(s, 'idle', minsAgo(45)),
  ] }));
  await core.recordHeartbeat(pool, deviceId, {});
  await drain();
  await core.recordHeartbeat(pool, deviceId, {}); // after the rebuild, so a slow run can't let it go offline
  const period = core.resolvePeriod({ period: 'day' }, core.todayIst());
  const o = await core.dashboardOverview(pool, { period });
  const b = o.people.find((p) => p.id === empC);
  assert.equal(b.group, 'idle');
  assert.ok(b.timeline.some((t) => t.group === 'working') && b.timeline.some((t) => t.group === 'idle'), 'today\'s timeline');
  assert.ok(b.working > 0 && b.productivity > 0);
  assert.equal(o.rightNow.total, o.people.length);
  assert.equal(o.rightNow.online + o.rightNow.offline, o.rightNow.total);
  assert.ok(o.people.every((p) => p.id !== null), 'only employees with a PC');
  assert.ok(o.alerts.some((a) => a.key === `idle-${empC}`), 'idle for 45 min is an alert (threshold 30)');
  const upd = o.alerts.find((a) => a.key === 'agent-update');
  assert.ok(upd && upd.latest === '0.5.1' && upd.count >= 1);
  assert.ok(o.devices.list.find((d) => d.pcName === 'PC-OV-NEW').issues >= 1, 'not assigned is an issue');
  assert.equal(o.departments.reduce((n, d) => n + d.total, 0), o.people.length);
  // department filter: only that department's people and PCs
  const acc = o.departmentsList.find((d) => d.name === 'Accountant');
  const f = await core.dashboardOverview(pool, { period, dept: acc.id });
  assert.ok(f.people.every((p) => p.designationId === acc.id));
  assert.ok(f.devices.list.every((d) => d.employeeId), 'unassigned PCs are not in a department view');
  assert.equal(core.compareVersions('0.4.4', '0.5.0') < 0, true);
  assert.equal(core.compareVersions('0.5.0+abc', '0.5.0'), 0);
});

test('people: everyone who has or had a PC; one employee\'s day in detail', async () => {
  const period = core.resolvePeriod({ period: 'day' }, core.todayIst());
  const list = await core.peopleList(pool, { period });
  const c = list.people.find((p) => p.name === 'Dash Test');
  assert.ok(c, 'an employee with a PC is listed');
  assert.equal(c.pc?.name, 'PC-OV');
  assert.equal(c.pc.kind, 'update', 'v0.4.0 while v0.5.1 exists: agent update needed');
  assert.ok(c.working > 0 && c.timeline.length > 0);
  const inactive = (await pool.query(`SELECT id FROM employees WHERE NOT EXISTS (SELECT 1 FROM monitoring.device_assignments da WHERE da.employee_id = employees.id) LIMIT 1`)).rows[0];
  if (inactive) assert.ok(!list.people.some((p) => p.id === inactive.id), 'never-monitored employees are not listed');

  const d = await core.employeeDay(pool, c.id, core.todayIst());
  assert.equal(d.employee.name, 'Dash Test');
  assert.equal(d.pc.name, 'PC-OV');
  assert.ok(d.totals.working > 0 && d.totals.productivity !== null);
  assert.ok(d.periods.some((p) => p.state === 'active') && d.periods.some((p) => p.state === 'idle'));
  for (let i = 1; i < d.periods.length; i += 1) assert.ok(d.periods[i].start >= d.periods[i - 1].start, 'periods in time order');
  assert.ok(d.attention.some((a) => a.kind === 'idle'), 'idle for 45 min needs attention');
  assert.ok(d.attention.some((a) => a.kind === 'update'));
  assert.equal(d.sessions.length, 1);
  await assert.rejects(core.employeeDay(pool, crypto.randomUUID(), core.todayIst()), { statusCode: 404 });
  await assert.rejects(core.employeeDay(pool, 'x', core.todayIst()), { statusCode: 404 });
});

test('performance: day vs usual, week with present / late / absent days', async () => {
  const empD = (await admin.query(
    `INSERT INTO employees (name, employee_no, is_active) VALUES ('Perf Test', 'EMP901', true) RETURNING id`)).rows[0].id;
  const { deviceId } = await core.registerDevice(pool, { machineGuid: 'g-perf', machineName: 'PC-PERF', employeeId: empD });
  await assignedEarlier(pool, deviceId, 30);
  // three days ago 09:00-12:00 IST (on time); yesterday 10:00-13:00 IST (late, 40 min idle)
  const istAt = (daysAgo, hhmm) => new Date(Date.parse(`${core.istDay(Date.now() - daysAgo * 86400000)}T${hhmm}:00+05:30`)).toISOString();
  const s1 = crypto.randomUUID(); const s2 = crypto.randomUUID();
  await core.applyEvents(pool, deviceId, core.parseEventBatch({ events: [
    ev(s1, 'session_start', istAt(3, '09:00'), {}), ev(s1, 'session_end', istAt(3, '12:00'), { reason: 'shutdown' }),
    ev(s2, 'session_start', istAt(1, '10:00'), {}), ev(s2, 'idle', istAt(1, '11:00')), ev(s2, 'active', istAt(1, '11:40')),
    ev(s2, 'session_end', istAt(1, '13:00'), { reason: 'shutdown' }),
  ] }));
  await drain();
  const yesterday = core.istDay(Date.now() - 86400000);
  const d = await core.employeePerformance(pool, empD, core.resolvePerfPeriod({ mode: 'day', day: yesterday }));
  assert.equal(Math.round(d.day.working), 3 * 3600);
  assert.equal(Math.round(d.day.idle), 40 * 60);
  assert.equal(d.day.late, true, 'first in 10:00 is after 09:30');
  assert.equal(d.day.idleAlerts.length, 1, 'one idle stretch over 30 min');
  assert.equal(Math.round(d.day.longestIdle.sec), 40 * 60);
  assert.equal(d.usual.days, 1, 'usual = the earlier day with activity');
  assert.equal(Math.round(d.usual.working), 3 * 3600);
  assert.equal(Math.round(d.hours[10].active), 3600);
  assert.equal(Math.round(d.hours[11].idle), 40 * 60);

  const c = await core.employeePerformance(pool, empD, core.resolvePerfPeriod({ mode: 'custom', from: core.istDay(Date.now() - 3 * 86400000), to: yesterday }));
  assert.equal(c.range.present, 2);
  assert.deepEqual(c.range.late, [yesterday]);
  const workDays = [2].map((n) => core.istDay(Date.now() - n * 86400000)).filter((day) => new Date(`${day}T00:00:00Z`).getUTCDay() !== 0);
  assert.deepEqual(c.range.absences, workDays, 'a work day (Mon-Sat) without activity is an absence');
  assert.equal(c.range.productivity, Math.round(((6 * 3600 - 2400) * 1000) / (6 * 3600)) / 10);
  assert.throws(() => core.resolvePerfPeriod({ mode: 'custom', from: '2026-01-01', to: '2026-12-31' }), { statusCode: 400 });
  assert.equal(core.resolvePerfPeriod({ mode: 'week', day: '2026-12-09' }).from, '2026-12-07', 'weeks start on Monday');
  assert.equal(core.resolvePerfPeriod({ mode: 'month', day: '2026-12-09' }).prevFrom, '2026-11-01');
});

test('person alerts (worked out, acknowledged with a note), unassign / assign with notes, history and audit', async () => {
  const empE = (await admin.query(
    `INSERT INTO employees (name, employee_no, is_active) VALUES ('Alert Test', 'EMP902', true) RETURNING id`)).rows[0].id;
  const { deviceId } = await core.registerDevice(pool, { machineGuid: 'g-pa', machineName: 'PC-PA', employeeId: empE });
  await assignedEarlier(pool, deviceId, 30);
  const istAt = (daysAgo, hhmm) => new Date(Date.parse(`${core.istDay(Date.now() - daysAgo * 86400000)}T${hhmm}:00+05:30`)).toISOString();
  // a day 2 days ago: in 10:00 (late), 40 min idle from 11:00, out 16:00 (left early, day ends 18:00)
  const s1 = crypto.randomUUID();
  await core.applyEvents(pool, deviceId, core.parseEventBatch({ events: [
    ev(s1, 'session_start', istAt(2, '10:00'), {}), ev(s1, 'idle', istAt(2, '11:00')), ev(s1, 'active', istAt(2, '11:40')),
    ev(s1, 'session_end', istAt(2, '16:00'), { reason: 'shutdown' }),
  ] }));
  await drain();
  const day = core.istDay(Date.now() - 2 * 86400000);
  const work = new Date(`${day}T00:00:00Z`).getUTCDay() !== 0; // Sunday is not a work day
  const r = await core.personAlerts(pool, empE, { from: day, to: day });
  const kinds = r.alerts.map((a) => a.kind).sort();
  assert.deepEqual(kinds, work ? ['idle', 'late_start', 'left_early'] : ['idle']);
  assert.equal(r.open, r.alerts.length);
  const idle = r.alerts.find((a) => a.kind === 'idle');
  assert.equal(Math.round(idle.sec), 40 * 60);
  assert.equal(idle.pcName, 'PC-PA');

  const ack = await core.acknowledgePersonAlert(pool, empE, idle.key, 'Was in a meeting', actor);
  assert.equal(ack.changed, true);
  assert.equal((await core.acknowledgePersonAlert(pool, empE, idle.key, 'again', actor)).changed, false, 'only once');
  await assert.rejects(core.acknowledgePersonAlert(pool, empE, 'drop table', '', actor), { statusCode: 400 });
  const r2 = await core.personAlerts(pool, empE, { from: day, to: day });
  const idle2 = r2.alerts.find((a) => a.key === idle.key);
  assert.equal(idle2.open, false);
  assert.equal(idle2.ack.note, 'Was in a meeting');

  // unassign with a note, assign again with a note -> history + audit on the person
  assert.equal((await core.unassignDevice(pool, deviceId, actor, { note: 'Laptop returned to IT' })).changed, true);
  assert.equal((await core.unassignDevice(pool, deviceId, actor)).changed, false, 'already unassigned');
  await core.reassignDevice(pool, deviceId, empE, actor, { note: 'Issued again' });
  const h = await core.assignmentHistory(pool, empE);
  assert.deepEqual(h.slice(0, 3).map((x) => x.kind), ['assigned', 'unassigned', 'assigned']);
  assert.equal(h[0].note, 'Issued again');
  assert.equal(h[1].note, 'Laptop returned to IT');
  const dh = await core.deviceHistory(pool, deviceId);
  assert.equal(dh.current, null, 'assigned again: no open "Not assigned" stretch');
  assert.equal(dh.items[0].name, 'Alert Test');
  assert.equal(dh.items[0].note, 'Issued again');
  assert.deepEqual({ kind: dh.items[1].ended.kind, note: dh.items[1].ended.note }, { kind: 'unassigned', note: 'Laptop returned to IT' });
  assert.ok(dh.health.shotsToday >= 0);
  const a = await core.personAudit(pool, empE, { from: new Date(Date.now() - 86400000), to: new Date(Date.now() + 60000) });
  const actions = a.map((x) => x.action);
  for (const want of ['person_alert_acknowledge', 'device_unassign', 'device_reassign']) assert.ok(actions.includes(want), want);
});

test('settings: saved in the panel, applied to the server (env + rules), validated, reset, audited; all alerts', async () => {
  const before = await core.listSettings(pool);
  const target = before.find((x) => x.key === 'PRODUCTIVITY_TARGET');
  assert.equal(target.source === 'panel', false);
  assert.equal(await core.saveSettings(pool, { PRODUCTIVITY_TARGET: '80', SCREENSHOT_INTERVAL_SECONDS: '300', LATE_AFTER: '9:45' }, actor), 3);
  assert.equal(core.PRODUCTIVITY_TARGET, 80, 'live binding updated');
  assert.equal(process.env.SCREENSHOT_INTERVAL_SECONDS, '300');
  assert.equal(core.agentSettings().screenshotIntervalSeconds, 300, 'agents get it on the next heartbeat');
  assert.equal(core.lateAfterMinutes(), 9 * 60 + 45);
  assert.equal(await core.saveSettings(pool, { PRODUCTIVITY_TARGET: '80' }, actor), 0, 'no change');
  await assert.rejects(core.saveSettings(pool, { PRODUCTIVITY_TARGET: '150' }, actor), { statusCode: 400 });
  await assert.rejects(core.saveSettings(pool, { LATE_AFTER: '25:00' }, actor), { statusCode: 400 });
  await assert.rejects(core.saveSettings(pool, { NOPE: '1' }, actor), { statusCode: 400 });
  const after = await core.listSettings(pool);
  assert.equal(after.find((x) => x.key === 'PRODUCTIVITY_TARGET').source, 'panel');
  assert.equal(await core.saveSettings(pool, { PRODUCTIVITY_TARGET: null, SCREENSHOT_INTERVAL_SECONDS: null, LATE_AFTER: null }, actor), 3);
  assert.equal(core.PRODUCTIVITY_TARGET, Number(target.fallback), 'back to the default');
  assert.equal(process.env.SCREENSHOT_INTERVAL_SECONDS, before.find((x) => x.key === 'SCREENSHOT_INTERVAL_SECONDS').source === 'env' ? before.find((x) => x.key === 'SCREENSHOT_INTERVAL_SECONDS').value : undefined);
  const { rows } = await pool.query(`SELECT details FROM monitoring.audit_log WHERE action = 'settings_change' ORDER BY id`);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].details.changes.length, 3);

  const today = core.todayIst();
  const all = await core.allAlerts(pool, { from: core.istDay(Date.now() - 6 * 86400000), to: today });
  assert.ok(all.alerts.length > 0 && all.alerts.every((a) => a.key));
  assert.ok(all.alerts.some((a) => a.employeeName === 'Alert Test'), 'person alerts of everyone with a PC');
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

// UI redesign backend: device details, archive, on-demand screenshot, per-device queries (scratch *_test database).
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import * as core from '../src/index.js';
import { setupDb } from './helpers.js';

let admin, pool, empA;
const actor = { employeeId: null, username: 'hrms_admin', ip: '127.0.0.1' };
before(async () => { ({ admin, pool, empA } = await setupDb()); });
after(async () => { await pool.end(); await admin.end(); });
const audits = async (id, action) => (await pool.query(
  'SELECT COUNT(*)::int n FROM monitoring.audit_log WHERE target_id = $1 AND action = $2', [id, action])).rows[0].n;

test('location and tags: cleaned, saved, audited; no-op when unchanged', async () => {
  const { deviceId } = await core.registerDevice(pool, { machineGuid: 'p-1', machineName: 'PC-P1' });
  const r = await core.updateDeviceDetails(pool, deviceId, { location: '  Accounts desk,   2nd floor ', tags: 'Laptop, ground floor, laptop,' }, actor);
  assert.equal(r.changed, true);
  const [d] = await core.listDevices(pool, { deviceId });
  assert.equal(d.location, 'Accounts desk, 2nd floor');
  assert.deepEqual(d.tags, ['Laptop', 'ground floor'], 'trimmed, empty dropped, duplicates (any case) removed, first spelling kept');
  assert.equal((await core.updateDeviceDetails(pool, deviceId, { location: 'Accounts desk, 2nd floor', tags: d.tags }, actor)).changed, false);
  assert.equal(await audits(deviceId, 'device_edit'), 1);
  await assert.rejects(core.updateDeviceDetails(pool, deviceId, { tags: Array.from({ length: 11 }, (_, i) => `t${i}`) }, actor), { statusCode: 400 });
});

test('archive: hidden from lists, token dead, re-register refused, history kept', async () => {
  const reg = await core.registerDevice(pool, { machineGuid: 'p-arch', machineName: 'PC-ARCH', employeeId: empA });
  await core.archiveDevice(pool, reg.deviceId, actor);
  assert.equal((await core.listDevices(pool)).some((d) => d.id === reg.deviceId), false);
  assert.equal((await core.listDevices(pool, { includeArchived: true })).some((d) => d.id === reg.deviceId), true);
  await assert.rejects(core.authenticateDevice(pool, `Bearer ${reg.deviceToken}`), { statusCode: 401 });
  await assert.rejects(core.registerDevice(pool, { machineGuid: 'p-arch', machineName: 'PC-ARCH' }), { statusCode: 401 });
  await assert.rejects(core.archiveDevice(pool, reg.deviceId, actor), { statusCode: 404 }, 'only once');
  assert.equal(await audits(reg.deviceId, 'device_archive'), 1);

  // Archived & disabled section, then Restore: listed again, and the installer can register it again.
  assert.equal((await core.removedDevices(pool)).find((d) => d.id === reg.deviceId)?.archived, true);
  assert.deepEqual(await core.restoreDevice(pool, reg.deviceId, actor), { restored: true, wasArchived: true });
  assert.equal((await core.removedDevices(pool)).some((d) => d.id === reg.deviceId), false);
  assert.equal((await core.listDevices(pool)).some((d) => d.id === reg.deviceId), true);
  const again = await core.registerDevice(pool, { machineGuid: 'p-arch', machineName: 'PC-ARCH' });
  assert.equal(again.deviceId, reg.deviceId, 'same device, history kept');
  await core.authenticateDevice(pool, `Bearer ${again.deviceToken}`);
  await assert.rejects(core.restoreDevice(pool, reg.deviceId, actor), { statusCode: 400 }, 'nothing to restore');
  assert.equal(await audits(reg.deviceId, 'device_restore'), 1);
});

test('restore a disabled PC: re-enabled, its token works again', async () => {
  const reg = await core.registerDevice(pool, { machineGuid: 'p-dis-r', machineName: 'PC-DIS-R' });
  await core.setDeviceDisabled(pool, reg.deviceId, true, actor);
  await assert.rejects(core.registerDevice(pool, { machineGuid: 'p-dis-r', machineName: 'PC-DIS-R' }), /disabled in the panel/);
  const row = (await core.removedDevices(pool)).find((d) => d.id === reg.deviceId);
  assert.equal(row?.archived, false);
  assert.ok(row.removed_at, 'when it was disabled, from the audit log');
  assert.deepEqual(await core.restoreDevice(pool, reg.deviceId, actor), { restored: true, wasArchived: false });
  await core.authenticateDevice(pool, `Bearer ${reg.deviceToken}`);
});

test('request screenshot: only assigned + online, once per request, rate-limited, audited', async () => {
  const un = await core.registerDevice(pool, { machineGuid: 'p-un', machineName: 'PC-UN2' });
  await core.recordHeartbeat(pool, un.deviceId, {});
  await assert.rejects(core.requestScreenshot(pool, un.deviceId, actor), { statusCode: 409, message: /Assign/ });

  const { deviceId } = await core.registerDevice(pool, { machineGuid: 'p-shot', machineName: 'PC-SHOT2', employeeId: empA });
  await pool.query(`UPDATE monitoring.devices SET last_seen = NOW() - INTERVAL '5 minutes', status = 'offline' WHERE id = $1`, [deviceId]);
  await assert.rejects(core.requestScreenshot(pool, deviceId, actor), { statusCode: 409, message: /offline/ });
  await core.recordHeartbeat(pool, deviceId, {});
  await core.requestScreenshot(pool, deviceId, actor);
  await assert.rejects(core.requestScreenshot(pool, deviceId, actor), { statusCode: 429 });
  assert.equal(await core.takeCaptureRequest(pool, deviceId), true, 'the next heartbeat gets captureNow');
  assert.equal(await core.takeCaptureRequest(pool, deviceId), false, 'only once');
  assert.equal(await audits(deviceId, 'screenshot_request'), 1);
});

test('Fast Startup shut down: a sleep right after sign-out is power_off, and so is its resume', async () => {
  const { deviceId } = await core.registerDevice(pool, { machineGuid: 'p-fs', machineName: 'PC-FS', employeeId: empA });
  const s = crypto.randomUUID();
  const base = Date.now() - 20 * 60000;
  const at = (sec) => new Date(base + sec * 1000).toISOString();
  const ev = (type, sec) => ({ eventId: crypto.randomUUID(), type, sessionId: s, at: at(sec), data: {} });
  await core.applyEvents(pool, deviceId, core.parseEventBatch({ events: [
    ev('session_start', 0),
    ev('sleep', 60), ev('resume', 120),                    // ordinary sleep while signed in
    ev('logoff', 180), ev('sleep', 181), ev('resume', 300), // Start > Shut down with Fast Startup
    ev('logon', 310), ev('logoff', 400), ev('sleep', 400 + core.SHUTDOWN_AFTER_LOGOFF_SECONDS + 5), // too late: a sleep
  ] }));
  const { rows } = await core.deviceEvents(pool, deviceId, core.istDay(new Date(base)), { limit: 50 });
  const got = rows.filter((r) => r.type === 'sleep' || r.type === 'resume').reverse().map((r) => `${r.type}:${r.power_off}`);
  assert.deepEqual(got, ['sleep:false', 'resume:false', 'sleep:true', 'resume:true', 'sleep:false']);
});

test('per-device queries: sessions, events, state changes, live sessions and audit filtered to the device', async () => {
  const { deviceId } = await core.registerDevice(pool, { machineGuid: 'p-q', machineName: 'PC-Q', employeeId: empA });
  await pool.query(`UPDATE monitoring.device_assignments SET valid_from = valid_from - INTERVAL '1 day' WHERE device_id = $1`, [deviceId]);
  const s = crypto.randomUUID();
  const at = (m) => new Date(Date.now() - m * 60000).toISOString();
  const ev = (type, m, data = {}) => ({ eventId: crypto.randomUUID(), type, sessionId: s, at: at(m), data });
  await core.applyEvents(pool, deviceId, core.parseEventBatch({ events: [ev('session_start', 40), ev('idle', 30), ev('active', 20), ev('lock', 10)] }));
  await core.recordHeartbeat(pool, deviceId, {});
  for (let i = 0; i < 10 && (await core.runRollups(pool)) > 0; i += 1) { /* settle */ }
  const day = core.todayIst();
  const sessions = await core.deviceSessions(pool, deviceId, day);
  assert.equal(sessions.length, 1);
  const events = await core.deviceEvents(pool, deviceId, day, { limit: 2 });
  assert.equal(events.total, 4);
  assert.equal(events.rows.length, 2);
  assert.equal(events.rows[0].type, 'lock', 'newest first');
  const changes = await core.recentStateChanges(pool, deviceId);
  assert.deepEqual(changes.map((c) => `${c.from}->${c.to}`), ['active->locked', 'idle->active', 'active->idle']);
  await core.updateDeviceDetails(pool, deviceId, { location: 'x' }, actor);
  const aud = await core.listAudit(pool, { deviceId });
  assert.ok(aud.length >= 1 && aud.every((a) => a.target_id === deviceId));
  assert.deepEqual(await core.listLiveSessions(pool, { deviceId }), []);
});

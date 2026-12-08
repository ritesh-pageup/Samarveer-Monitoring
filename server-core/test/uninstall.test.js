// Uninstall protection: one-time uninstall codes and the 'agent_stopped' tamper alert (scratch *_test database).
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import * as core from '../src/index.js';
import { setupDb } from './helpers.js';

let admin, pool, empA;
const actor = { employeeId: null, username: 'hrms_admin', ip: '127.0.0.1' };
before(async () => { ({ admin, pool, empA } = await setupDb()); });
after(async () => { await pool.end(); await admin.end(); });

const device = async (guid) => (await core.registerDevice(pool, { machineGuid: guid, machineName: `PC-${guid}`, employeeId: empA })).deviceId;
const verify = (machineGuid, code) => core.verifyUninstallCode(pool, { machineGuid, code });
const audits = async (deviceId, action) => (await pool.query(
  'SELECT COUNT(*)::int n FROM monitoring.audit_log WHERE target_id = $1 AND action = $2', [deviceId, action])).rows[0].n;

test('a code works once, only for its PC, and is stored as a hash', async () => {
  const id = await device('u-1');
  const other = await device('u-2');
  const { code, expiresAt } = await core.createUninstallCode(pool, id, actor);
  assert.match(code, /^[2-9A-HJKMNP-Z]{4}-[2-9A-HJKMNP-Z]{4}-[2-9A-HJKMNP-Z]{4}$/);
  assert.ok(new Date(expiresAt) > new Date(Date.now() + 50 * 60000));
  const stored = await pool.query('SELECT code_hash FROM monitoring.uninstall_codes WHERE device_id = $1', [id]);
  assert.ok(!stored.rows[0].code_hash.includes(code.replace(/-/g, '')), 'only a hash is stored');

  await assert.rejects(verify('u-2', code), { statusCode: 403 }, "another PC's code is refused");
  await assert.rejects(verify('no-such-guid', code), { statusCode: 403 });
  const ok = await verify('u-1', code.toLowerCase().replace(/-/g, ' ')); // typing variations are fine
  assert.equal(ok.deviceId, id);
  await assert.rejects(verify('u-1', code), { statusCode: 403 }, 'single use');
  assert.equal(await audits(id, 'uninstall_code_created'), 1);
  assert.equal(await audits(id, 'device_uninstall_authorized'), 1);
  assert.equal(await audits(other, 'uninstall_code_rejected'), 1);
});

test('five wrong tries cancel the code; a new code replaces the old one; expired codes fail', async () => {
  const id = await device('u-3');
  const first = await core.createUninstallCode(pool, id, actor);
  const second = await core.createUninstallCode(pool, id, actor);
  await assert.rejects(verify('u-3', first.code), { statusCode: 403 }, 'the earlier code stopped working');
  for (let i = 0; i < 4; i += 1) await assert.rejects(verify('u-3', 'AAAA-BBBB-CCCC'), { statusCode: 403 });
  // 1 (old code) + 4 wrong = 5 failures on the current code -> cancelled, even the right code fails now
  await assert.rejects(verify('u-3', second.code), { statusCode: 403 });
  const third = await core.createUninstallCode(pool, id, actor);
  await pool.query(`UPDATE monitoring.uninstall_codes SET expires_at = NOW() - INTERVAL '1 minute' WHERE device_id = $1`, [id]);
  await assert.rejects(verify('u-3', third.code), { statusCode: 403 }, 'expired');
});

test('service stopped without a Windows shutdown -> agent_stopped alert after 3 min; shutdown, upgrade and authorized uninstall -> none', async () => {
  const sweep = async () => core.sweepOfflineDevices(pool);
  const back = (id, mins) => pool.query(`UPDATE monitoring.devices SET stopped_at = stopped_at - make_interval(mins => $2) WHERE id = $1`, [id, mins]);
  const alerts = async (id) => (await pool.query(
    `SELECT COUNT(*)::int n FROM monitoring.alerts WHERE device_id = $1 AND kind = 'agent_stopped' AND resolved_at IS NULL`, [id])).rows[0].n;

  // Someone stops / removes the service and it stays away
  const t = await device('u-tamper');
  await core.recordHeartbeat(pool, t, { state: 'service_stopping' });
  await sweep();
  assert.equal(await alerts(t), 0, 'no alert within the grace period (an upgrade is back within it)');
  await back(t, 4);
  const raised = await sweep();
  assert.equal(await alerts(t), 1);
  assert.ok(raised.some((a) => a.device_id === t && /stopped without a Windows shutdown/.test(a.message)));
  await core.recordHeartbeat(pool, t, {});
  assert.equal(await alerts(t), 0, 'resolved when the agent is back');

  // Windows shutdown: normal, no alert
  const s = await device('u-shutdown');
  await core.recordHeartbeat(pool, s, { state: 'stopping' });
  await pool.query(`UPDATE monitoring.devices SET last_seen = NOW() - INTERVAL '10 minutes' WHERE id = $1`, [s]);
  await sweep();
  assert.equal(await alerts(s), 0);

  // Upgrade: stopped, back within a minute -> nothing
  const u = await device('u-upgrade');
  await core.recordHeartbeat(pool, u, { state: 'service_stopping' });
  await core.recordHeartbeat(pool, u, { agentVersion: '0.3.0' });
  await back(u, 10);
  await sweep();
  assert.equal(await alerts(u), 0);

  // Authorized uninstall: marked uninstalled, no alert
  const a = await device('u-auth');
  const { code } = await core.createUninstallCode(pool, a, actor);
  await verify('u-auth', code);
  await core.recordHeartbeat(pool, a, { state: 'service_stopping' });
  await back(a, 10);
  await sweep();
  assert.equal(await alerts(a), 0);
  const row = (await pool.query('SELECT stop_reason, uninstalled_at FROM monitoring.devices WHERE id = $1', [a])).rows[0];
  assert.equal(row.stop_reason, 'uninstalled');
  assert.ok(row.uninstalled_at);
});

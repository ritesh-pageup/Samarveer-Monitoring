// Phase 6: live-session rules (no AWS: the device's channel ARN is preset and viewer config is faked).
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import * as core from '../src/index.js';
import { setupDb } from './helpers.js';

let admin, pool, empA, empB, devA, devB;
const alice = { employeeId: null, username: 'hrms_admin', ip: '127.0.0.1' };
const bob = { employeeId: null, username: 'other_admin', ip: '127.0.0.1' };
const fakeViewer = async (arn, clientId) => ({ role: 'VIEWER', channelArn: arn, clientId, signalingUrl: 'wss://example.invalid/', iceServers: [] });
const settings = (over = {}) => ({ ...core.liveSettings({}), ...over });
const opts = (over) => ({ settings: settings(over), getViewerConfig: fakeViewer });

before(async () => {
  ({ admin, pool, empA, empB } = await setupDb());
  devA = (await core.registerDevice(pool, { machineGuid: 'g-la', machineName: 'PC-LA', employeeId: empA })).deviceId;
  devB = (await core.registerDevice(pool, { machineGuid: 'g-lb', machineName: 'PC-LB', employeeId: empB })).deviceId;
  await pool.query(`UPDATE monitoring.devices SET kvs_channel_arn = 'arn:aws:kinesisvideo:ap-south-1:000000000000:channel/test/1'`);
});
after(async () => { await pool.end(); await admin.end(); });

test('no live view for a PC that has no employee yet', async () => {
  const { deviceId } = await core.registerDevice(pool, { machineGuid: 'g-lu', machineName: 'PC-LU' });
  await core.recordHeartbeat(pool, deviceId, {});
  await assert.rejects(core.startLiveSession(pool, null, deviceId, alice, opts()), { statusCode: 409, message: /Assign this PC/ });
});

test('settings: defaults and env', () => {
  assert.equal(core.liveSettings({}).dailyCapSeconds, 500 * 60);
  assert.equal(core.liveSettings({ LIVE_DAILY_CAP_MINUTES: '30' }).dailyCapSeconds, 1800);
  assert.equal(core.liveSettings({ LIVE_ENABLED: 'false' }).liveEnabled, false);
  assert.equal(core.liveSettings({ LIVE_FPS: '60' }).fps, 15);
  // C2: standard 10 FPS at 0.8-1.0 Mbps (default 0.9), high quality 15 FPS
  assert.deepEqual(core.encoderSettings('standard', core.liveSettings({})), { quality: 'standard', fps: 10, targetKbps: 900, maxWidth: 1280 });
  assert.deepEqual(core.encoderSettings('hq', core.liveSettings({})), { quality: 'hq', fps: 15, targetKbps: 1500, maxWidth: 1280 });
  assert.equal(core.liveSettings({ LIVE_TARGET_KBPS: '2000' }).targetKbps, 1000, 'standard bitrate stays within 0.8-1.0 Mbps');
  assert.equal(core.liveSettings({ LIVE_TARGET_KBPS: '500' }).targetKbps, 800);
});

test('C2: quality chosen at start reaches the agent in startLive', async () => {
  const fakeMaster = async () => ({ signalingUrl: 'wss://example.invalid/', iceServers: [] });
  await assert.rejects(core.startLiveSession(pool, null, devA, alice, { ...opts(), quality: 'ultra' }), { statusCode: 400 });
  const hq = await core.startLiveSession(pool, null, devA, alice, { ...opts(), quality: 'hq' });
  assert.equal(hq.session.fps, 15);
  let c = await core.liveCommandForAgent(pool, null, devA, null, { settings: settings(), getMasterConfig: fakeMaster });
  assert.deepEqual([c.startLive.quality, c.startLive.fps, c.startLive.targetKbps], ['hq', 15, 1500]);
  await core.stopLiveSession(pool, hq.session.id, alice);
  const std = await core.startLiveSession(pool, null, devA, alice, opts());
  c = await core.liveCommandForAgent(pool, null, devA, null, { settings: settings(), getMasterConfig: fakeMaster });
  assert.deepEqual([c.startLive.quality, c.startLive.fps, c.startLive.targetKbps], ['standard', 10, 900]);
  await core.stopLiveSession(pool, std.session.id, alice);
  const hist = await core.listLiveSessions(pool, { limit: 2 });
  assert.deepEqual(hist.map((h) => h.quality), ['standard', 'hq']);
});

test('mid-session quality change reaches the agent via the heartbeat (no new session/audit)', async () => {
  const fakeMaster = async () => ({ signalingUrl: 'wss://example.invalid/', iceServers: [] });
  await core.recordHeartbeat(pool, devB, {}); // keep devB online
  const { session } = await core.startLiveSession(pool, null, devB, bob, opts()); // standard
  // Agent already on the session: the heartbeat carries the current encoder settings for reconcile.
  let c = await core.liveCommandForAgent(pool, null, devB, session.id, { settings: settings(), getMasterConfig: fakeMaster });
  assert.equal(c.liveReconfigure.sessionId, session.id);
  assert.deepEqual([c.liveReconfigure.fps, c.liveReconfigure.targetKbps], [10, 900]);

  const changed = await core.changeLiveQuality(pool, session.id, bob, 'hq', settings());
  assert.deepEqual([changed.quality, changed.fps, changed.targetKbps], ['hq', 15, 1500]);
  c = await core.liveCommandForAgent(pool, null, devB, session.id, { settings: settings(), getMasterConfig: fakeMaster });
  assert.deepEqual([c.liveReconfigure.fps, c.liveReconfigure.targetKbps], [15, 1500]);

  await assert.rejects(core.changeLiveQuality(pool, session.id, alice, 'standard', settings()), { statusCode: 409 }); // not your session
  const audits = await pool.query("SELECT COUNT(*)::int n FROM monitoring.audit_log WHERE action IN ('live_start','live_stop') AND target_id = $1", [devB]);
  await core.stopLiveSession(pool, session.id, bob);
  const after = await pool.query("SELECT COUNT(*)::int n FROM monitoring.audit_log WHERE action IN ('live_start','live_stop') AND target_id = $1", [devB]);
  assert.equal(after.rows[0].n, audits.rows[0].n + 1, 'quality change added no audit row; only the stop did');
  await assert.rejects(core.changeLiveQuality(pool, session.id, bob, 'standard', settings()), { statusCode: 409 }); // ended
});

test('start -> playing heartbeats -> stop; audited; minutes counted only while playing', async () => {
  const r = await core.startLiveSession(pool, null, devA, alice, opts());
  assert.equal(r.viewer.clientId, r.session.id);
  assert.equal(r.session.employeeName, 'Asha Verma');
  let hb = await core.liveHeartbeat(pool, r.session.id, alice, { playing: false }, settings());
  assert.equal(hb.stop, false);
  hb = await core.liveHeartbeat(pool, r.session.id, alice, { playing: true }, settings());
  assert.equal(hb.status, 'live');
  // pretend video has played for 2 minutes
  await pool.query(`UPDATE monitoring.live_sessions SET media_started_at = NOW() - interval '2 minutes' WHERE id = $1`, [r.session.id]);
  hb = await core.liveHeartbeat(pool, r.session.id, alice, { playing: true }, settings());
  assert.ok(hb.remainingSeconds <= 500 * 60 - 119);
  await assert.rejects(core.liveHeartbeat(pool, r.session.id, bob, { playing: true }, settings()), { statusCode: 403 });
  const s = await core.stopLiveSession(pool, r.session.id, alice);
  assert.equal(s.status, 'ended');
  assert.ok(s.media_seconds >= 119 && s.media_seconds <= 125);
  assert.equal(await core.stopLiveSession(pool, r.session.id, alice), null, 'stopping twice is a no-op');
  const actions = (await core.listAudit(pool, { limit: 2 })).map((a) => a.action);
  assert.deepEqual(actions, ['live_stop', 'live_start']);
  assert.ok((await core.liveUsageToday(pool)) >= 119);
});

test('several live views at once: different PCs by different admins; an old agent serves one viewer per PC', async () => {
  const r = await core.startLiveSession(pool, null, devA, alice, opts());
  const other = await core.startLiveSession(pool, null, devB, bob, opts());
  assert.notEqual(other.session.id, r.session.id, 'another PC is not blocked');
  // devA's agent is older than 0.5.6: it streams to one viewer, so a second viewer of the same PC is refused.
  await assert.rejects(core.startLiveSession(pool, null, devA, bob, opts()),
    (e) => e.statusCode === 409 && /hrms_admin is already watching this PC/.test(e.message) && /0\.5\.6/.test(e.message));
  await core.stopLiveSession(pool, r.session.id, alice);
  await core.stopLiveSession(pool, other.session.id, bob);
  const hist = await core.listLiveSessions(pool);
  assert.equal(hist[0].status, 'failed', 'never played = failed');
  assert.equal(hist[0].admin_username, 'other_admin');
});

test('agent 0.5.6+: viewers of one PC share one stream (one encode), quality = highest asked, stream survives the first viewer leaving', async () => {
  await pool.query(`UPDATE monitoring.devices SET agent_version = '0.5.6' WHERE id = $1`, [devA]);
  const fakeMaster = async () => ({ signalingUrl: 'wss://example.invalid/m', iceServers: [] });
  const cmd = (serving) => core.liveCommandForAgent(pool, null, devA, serving, { getMasterConfig: fakeMaster });
  const a = await core.startLiveSession(pool, null, devA, alice, { ...opts(), screenId: 'alice-tab-1' });
  const stream = a.session.id;
  assert.equal((await cmd(null)).startLive.sessionId, stream, 'the agent serves the stream (= first viewer id)');
  const b = await core.startLiveSession(pool, null, devA, bob, { ...opts(), quality: 'hq', screenId: 'bob-tab-1' });
  assert.equal(a.viewer.clientId, a.session.id);
  assert.equal(b.viewer.clientId, b.session.id, 'each viewer has its own signaling client id');
  let c = await cmd(stream);
  assert.equal(c.startLive, undefined, 'the second viewer joins the running stream: no restart');
  assert.equal(c.liveReconfigure.quality, 'hq', 'one encode for all: the highest quality any viewer picked');
  assert.equal(await core.markAgentReady(pool, devA, stream), true);
  assert.equal((await core.liveHeartbeat(pool, b.session.id, bob, {}, settings())).agentReady, true, 'ready for every viewer of the stream');
  const a2 = await core.startLiveSession(pool, null, devA, alice, { ...opts(), screenId: 'alice-tab-2' });
  assert.equal((await core.liveHeartbeat(pool, a2.session.id, alice, {}, settings())).agentReady, true, 'joining a connected stream: ready at once');
  await core.stopLiveSession(pool, a.session.id, alice);
  c = await cmd(stream);
  assert.equal(c.stopLive, undefined, 'others still watch: the stream goes on under the same id');
  assert.equal(c.startLive, undefined);
  await core.stopLiveSession(pool, b.session.id, bob);
  assert.equal((await cmd(stream)).liveReconfigure.quality, 'standard', 'the hq viewer left');
  // Viewers per PC are capped.
  await assert.rejects(core.startLiveSession(pool, null, devA, bob, { ...opts({ maxViewersPerPc: 1 }), screenId: 'bob-tab-2' }),
    (e) => e.statusCode === 409 && /already has 1 viewers/.test(e.message));
  await core.stopLiveSession(pool, a2.session.id, alice);
  assert.deepEqual(await cmd(stream), { stopLive: { sessionId: stream } }, 'last viewer gone: the agent stops');
});

test('screens: a new start on the same tab replaces it; a 5th screen ends the oldest (screen_limit)', async () => {
  const s = (screenId) => core.startLiveSession(pool, null, devA, alice, { ...opts({ maxViewersPerPc: 10 }), screenId });
  const first = await s('screen-one');
  const again = await s('screen-one');
  assert.equal((await core.liveHeartbeat(pool, first.session.id, alice, {}, settings())).reason, 'replaced');
  const others = [await s('screen-two'), await s('screen-three'), await s('screen-four')];
  for (const o of [again, ...others]) assert.equal((await core.liveHeartbeat(pool, o.session.id, alice, {}, settings())).stop, false, '4 screens are fine');
  const fifth = await s('screen-five');
  const hb = await core.liveHeartbeat(pool, again.session.id, alice, {}, settings());
  assert.deepEqual([hb.stop, hb.reason], [true, 'screen_limit'], 'the oldest screen gives way');
  for (const o of [...others, fifth]) assert.equal((await core.liveHeartbeat(pool, o.session.id, alice, {}, settings())).stop, false);
  const bobs = await core.startLiveSession(pool, null, devA, bob, { ...opts({ maxViewersPerPc: 10 }), screenId: 'screen-one' });
  assert.equal((await core.liveHeartbeat(pool, others[0].session.id, alice, {}, settings())).stop, false, "another admin's screens don't count");
  for (const o of [...others, fifth]) await core.stopLiveSession(pool, o.session.id, alice);
  await core.stopLiveSession(pool, bobs.session.id, bob);
  await pool.query(`UPDATE monitoring.devices SET agent_version = NULL WHERE id = $1`, [devA]);
});

test('daily cap: refused when used up; a playing session is stopped when it runs out', async () => {
  const used = await core.liveUsageToday(pool);
  await assert.rejects(core.startLiveSession(pool, null, devA, alice, opts({ dailyCapSeconds: used })), { statusCode: 429 });
  const r = await core.startLiveSession(pool, null, devA, alice, opts({ dailyCapSeconds: used + 60 }));
  await core.liveHeartbeat(pool, r.session.id, alice, { playing: true }, settings({ dailyCapSeconds: used + 60 }));
  await pool.query(`UPDATE monitoring.live_sessions SET media_started_at = NOW() - interval '61 seconds' WHERE id = $1`, [r.session.id]);
  const hb = await core.liveHeartbeat(pool, r.session.id, alice, { playing: true }, settings({ dailyCapSeconds: used + 60 }));
  assert.deepEqual([hb.stop, hb.status, hb.reason], [true, 'cap_reached', 'daily_cap']);
  const after = await core.liveHeartbeat(pool, r.session.id, alice, { playing: true }, settings());
  assert.equal(after.stop, true, 'ended sessions tell the viewer to stop');
});

test('offline / disabled PCs and disabled live view are refused', async () => {
  await pool.query(`UPDATE monitoring.devices SET last_seen = NOW() - interval '5 minutes' WHERE id = $1`, [devB]);
  await assert.rejects(core.startLiveSession(pool, null, devB, alice, opts()), { statusCode: 409 });
  await core.setDeviceDisabled(pool, devB, true, alice);
  await assert.rejects(core.startLiveSession(pool, null, devB, alice, opts()), { statusCode: 400 });
  await assert.rejects(core.startLiveSession(pool, null, devA, alice, opts({ liveEnabled: false })), { statusCode: 503 });
});

test('sweeper closes vanished viewers and sessions that never got video', async () => {
  const r = await core.startLiveSession(pool, null, devA, alice, opts());
  await core.liveHeartbeat(pool, r.session.id, alice, { playing: true }, settings());
  await pool.query(`UPDATE monitoring.live_sessions SET media_started_at = NOW() - interval '3 minutes', last_media_at = NOW() - interval '2 minutes' WHERE id = $1`, [r.session.id]);
  assert.equal(await core.sweepLiveSessions(pool), 1);
  const [s] = await core.listLiveSessions(pool, { limit: 1 });
  assert.deepEqual([s.status, s.end_reason], ['ended', 'viewer_gone']);
  assert.equal(s.media_seconds, 60, 'counted up to the last heartbeat with video');

  const r2 = await core.startLiveSession(pool, null, devA, alice, opts());
  await pool.query(`UPDATE monitoring.live_sessions SET requested_at = NOW() - interval '5 minutes' WHERE id = $1`, [r2.session.id]);
  assert.equal(await core.sweepLiveSessions(pool), 1);
  const s2 = (await core.listLiveSessions(pool)).find((x) => x.id === r2.session.id);
  assert.deepEqual([s2.status, s2.end_reason], ['failed', 'no_media']);
});

test('C1: heartbeat carries startLive / stopLive; viewer learns when the agent is ready', async () => {
  await core.setDeviceDisabled(pool, devB, false, alice); // re-enable for later tests
  const fakeMaster = async (deviceId) => ({ signalingUrl: `wss://example.invalid/${deviceId}`, iceServers: [], fps: 10 });
  const cmd = (agentSession) => core.liveCommandForAgent(pool, null, devA, agentSession, { getMasterConfig: fakeMaster });

  assert.deepEqual(await cmd(null), {}, 'no session: nothing, normal heartbeat interval');
  const r = await core.startLiveSession(pool, null, devA, alice, opts());
  let c = await cmd(null);
  assert.equal(c.startLive.sessionId, r.session.id);
  assert.equal(c.startLive.signalingUrl, `wss://example.invalid/${devA}`);
  assert.equal(c.heartbeatSeconds, core.LIVE_HEARTBEAT_SECONDS);
  assert.equal((await core.liveCommandForAgent(pool, null, devB, null, { getMasterConfig: fakeMaster })).startLive, undefined, 'other PCs are not told');

  assert.equal((await core.liveHeartbeat(pool, r.session.id, alice, {}, settings())).agentReady, false);
  assert.equal(await core.markAgentReady(pool, devB, r.session.id), false, 'only the session\'s own PC can be ready');
  assert.equal(await core.markAgentReady(pool, devA, r.session.id), true);
  assert.equal((await core.liveHeartbeat(pool, r.session.id, alice, {}, settings())).agentReady, true);

  c = await cmd(r.session.id);
  assert.equal(c.startLive, undefined, 'serving it already: no new start');
  assert.equal(c.heartbeatSeconds, core.LIVE_HEARTBEAT_SECONDS);
  assert.equal(c.liveReconfigure.sessionId, r.session.id, 'carries the current quality so a mid-session change can reach the agent');
  assert.equal((await cmd(null)).startLive.sessionId, r.session.id, 'agent lost it: fresh start (self-heals)');

  await core.stopLiveSession(pool, r.session.id, alice);
  assert.deepEqual(await cmd(r.session.id), { stopLive: { sessionId: r.session.id } });
  assert.equal(await core.markAgentReady(pool, devA, r.session.id), false, 'ended sessions cannot become ready');
});

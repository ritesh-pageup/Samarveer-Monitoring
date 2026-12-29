// Live provider: self-hosted signaling + TURN (the KVS replacement). Tokens must verify in live-server itself.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import * as core from '../src/index.js';
import { checkEnv } from '../src/config.js';
import { verifyToken } from '../../live-server/server.js';
import { setupDb } from './helpers.js';

const ENV = {
  LIVE_SIGNALING_URL: 'wss://live.example.com/signal',
  LIVE_SIGNALING_SECRET: 's'.repeat(40),
  LIVE_TURN_SECRET: 't'.repeat(24),
};
const alice = { employeeId: null, username: 'hrms_admin', ip: '127.0.0.1' };
let admin, pool, empA, devA;

before(async () => {
  ({ admin, pool, empA } = await setupDb());
  devA = (await core.registerDevice(pool, { machineGuid: 'g-lp', machineName: 'PC-LP', employeeId: empA })).deviceId;
});
after(async () => { await pool.end(); await admin.end(); });

const tokenOf = (url) => decodeURIComponent(new URL(url).searchParams.get('token'));

test('provider choice: self when LIVE_SIGNALING_URL is set, KVS otherwise, LIVE_PROVIDER wins', () => {
  assert.equal(core.liveProviderName(ENV), 'self');
  assert.equal(core.liveProviderName({}), 'kvs');
  assert.equal(core.liveProviderName({ ...ENV, LIVE_PROVIDER: 'kvs' }), 'kvs');
  assert.equal(core.createLiveProvider(ENV).name, 'self');
});

test('master / viewer URLs verify in the signaling server, with the right channel and role', async () => {
  const live = core.createLiveProvider(ENV);
  const ch = await live.channel(pool, devA);
  assert.equal(ch, devA, 'one channel per PC: its device id');
  const m = await live.master(ch);
  const v = await live.viewer(ch, 'session-123');
  assert.ok(m.signalingUrl.startsWith('wss://live.example.com/signal?token='));
  assert.deepEqual(verifyToken(tokenOf(m.signalingUrl), ENV.LIVE_SIGNALING_SECRET), { channel: devA, role: 'MASTER', clientId: null });
  assert.deepEqual(verifyToken(tokenOf(v.signalingUrl), ENV.LIVE_SIGNALING_SECRET), { channel: devA, role: 'VIEWER', clientId: 'session-123' });
  assert.equal(verifyToken(tokenOf(v.signalingUrl), 'x'.repeat(40)), null, 'another secret is refused');
  await assert.rejects(live.channel(pool, crypto.randomUUID()), { statusCode: 404 });
});

test('TURN credentials: coturn REST format, UDP / TCP / TLS servers on the signaling host', () => {
  const now = Date.UTC(2026, 11, 22, 10, 0, 0);
  const ice = core.selfIceServers(ENV, 'session-123', now);
  assert.deepEqual(ice[0].urls, ['stun:live.example.com:3478']);
  assert.deepEqual(ice[1].urls, ['turn:live.example.com:3478?transport=udp', 'turn:live.example.com:3478?transport=tcp', 'turns:live.example.com:5349?transport=tcp']);
  const exp = now / 1000 + 43200;
  assert.equal(ice[1].username, `${exp}:session-123`);
  // What coturn computes for use-auth-secret: base64(HMAC-SHA1(static-auth-secret, username)).
  assert.equal(ice[1].credential, crypto.createHmac('sha1', ENV.LIVE_TURN_SECRET).update(`${exp}:session-123`).digest('base64'));
  assert.equal(core.selfIceServers({ ...ENV, LIVE_TURN_HOST: 'turn.example.com' }, 'x', now)[1].urls[0], 'turn:turn.example.com:3478?transport=udp');
  // A second (dev) coturn on the same VPS: other ports.
  const dev = core.selfIceServers({ ...ENV, LIVE_TURN_PORT: '3480', LIVE_TURNS_PORT: '5352' }, 'x', now);
  assert.deepEqual(dev[0].urls, ['stun:live.example.com:3480']);
  assert.deepEqual(dev[1].urls, ['turn:live.example.com:3480?transport=udp', 'turn:live.example.com:3480?transport=tcp', 'turns:live.example.com:5352?transport=tcp']);
});

test('start a live session and the agent command use the self-hosted server', async () => {
  const live = core.createLiveProvider(ENV);
  const settings = core.liveSettings({});
  const r = await core.startLiveSession(pool, live, devA, alice, { settings });
  assert.deepEqual(verifyToken(tokenOf(r.viewer.signalingUrl), ENV.LIVE_SIGNALING_SECRET), { channel: devA, role: 'VIEWER', clientId: r.session.id });
  const cmd = await core.liveCommandForAgent(pool, live, devA, null, { settings });
  assert.equal(cmd.startLive.sessionId, r.session.id);
  assert.deepEqual(verifyToken(tokenOf(cmd.startLive.signalingUrl), ENV.LIVE_SIGNALING_SECRET).role, 'MASTER');
  assert.equal(cmd.startLive.iceServers.length, 2);
  assert.equal(cmd.startLive.fps, settings.fps);
  await core.stopLiveSession(pool, r.session.id, alice);
});

test('half-configured: the panel still starts, live view refuses with the reason, config warns', async () => {
  const bad = { LIVE_SIGNALING_URL: 'wss://live.example.com/signal', LIVE_SIGNALING_SECRET: 'short' };
  const live = core.createLiveProvider(bad);
  assert.equal(live.name, 'unconfigured');
  await assert.rejects(live.viewer('x', 'y'), (e) => e.statusCode === 503 && /LIVE_TURN_SECRET/.test(e.message));
  const { warnings } = checkEnv('admin-web', { ...bad, NODE_ENV: 'production' });
  assert.ok(warnings.some((w) => /live view is off: .*LIVE_TURN_SECRET/.test(w)), warnings.join(' | '));
  const short = checkEnv('admin-web', { ...ENV, LIVE_SIGNALING_SECRET: 'short' }).warnings;
  assert.ok(short.some((w) => /at least 32/.test(w)));
});

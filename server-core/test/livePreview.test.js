// Card live view (Devices page): page views, card streams, agent commands, limits, and independence from full live view.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import * as core from '../src/index.js';
import { setupDb } from './helpers.js';

const alice = { employeeId: null, username: 'hrms_admin', ip: '127.0.0.1' };
const bob = { employeeId: null, username: 'other_admin', ip: '127.0.0.1' };
const fakeViewer = async (channel, clientId) => ({ role: 'VIEWER', channel, clientId, signalingUrl: `wss://example.invalid/signal?c=${channel}`, iceServers: [] });
const fakeMaster = async (deviceId) => ({ role: 'MASTER', channel: `${deviceId}.p`, signalingUrl: 'wss://example.invalid/m', iceServers: [] });
const settings = (over = {}) => ({ ...core.previewSettings({}), ...over });
const start = (actor, ids, over) => core.startPreviewView(pool, null, actor, ids, { settings: settings(over), getViewerConfig: fakeViewer });
const cmd = (deviceId, serving = null) => core.previewCommandForAgent(pool, null, deviceId, serving, { settings: settings(), getMasterConfig: fakeMaster });

let admin, pool, empA, empB;
const pcs = {};

/** A registered, assigned, online PC with a given agent version. */
async function pc(name, { employee = empA, agentVersion = '0.5.4', online = true } = {}) {
  const { deviceId } = await core.registerDevice(pool, { machineGuid: `g-pv-${name}`, machineName: name, employeeId: employee, agentVersion });
  if (online) await core.recordHeartbeat(pool, deviceId, {});
  else await pool.query(`UPDATE monitoring.devices SET status = 'offline', last_seen = NOW() - interval '1 hour' WHERE id = $1`, [deviceId]);
  return deviceId;
}
const audits = async () => (await admin.query(`SELECT details FROM monitoring.audit_log WHERE action = 'live_preview' ORDER BY at`)).rows;
const previewsOf = async (viewId) => (await pool.query('SELECT device_id, status, end_reason FROM monitoring.live_previews WHERE view_id = $1', [viewId])).rows;

before(async () => {
  ({ admin, pool, empA, empB } = await setupDb());
  for (let i = 1; i <= 11; i++) pcs[`p${i}`] = await pc(`PC-${String(i).padStart(2, '0')}`);
  pcs.off = await pc('PC-OFF', { online: false });
  pcs.old = await pc('PC-OLD', { agentVersion: '0.5.3' });
  const { deviceId } = await core.registerDevice(pool, { machineGuid: 'g-pv-un', machineName: 'PC-UNASSIGNED', agentVersion: '0.5.4' });
  await core.recordHeartbeat(pool, deviceId, {});
  pcs.unassigned = deviceId;
});
after(async () => { await pool.end(); await admin.end(); });

test('start a page: one stream per card in page order, placeholders for the rest, one audit entry', async () => {
  const page = [pcs.p1, pcs.p2, pcs.off, pcs.unassigned, pcs.old];
  const r = await start(alice, page);
  assert.deepEqual(r.cards.map((c) => c.state), ['starting', 'starting', 'offline', 'unassigned', 'update_agent']);
  assert.equal(r.cards[0].viewer.channel, `${pcs.p1}.p`, 'its own preview channel, not the full live view channel');
  assert.equal(r.cards[0].viewer.clientId, r.cards[0].previewId);
  assert.equal(r.cards[2].viewer, undefined, 'no stream for an offline PC');
  assert.deepEqual(r.encoder, { maxWidth: 426, fps: 2, targetKbps: 150 });
  assert.ok(r.remainingSeconds > 0);
  const a = await audits();
  assert.equal(a.length, 1);
  assert.equal(a[0].details.count, 2);
  assert.deepEqual(a[0].details.machines, ['PC-01', 'PC-02']);
  await core.stopPreviewView(pool, r.viewId, alice);
});

test('at most 9 cards per page; bad ids refused', async () => {
  await assert.rejects(start(alice, Object.values(pcs).slice(0, 10)), { statusCode: 400 });
  await assert.rejects(start(alice, ['not-a-uuid']), { statusCode: 400 });
  await assert.rejects(start(alice, 'nope'), { statusCode: 400 });
});

test('agent commands: start on the next heartbeat, nothing while serving, stop when the page closes', async () => {
  const r = await start(alice, [pcs.p1]);
  const id = r.cards[0].previewId;
  let c = await cmd(pcs.p1);
  assert.equal(c.startPreview.previewId, id);
  assert.equal(c.startPreview.maxWidth, 426);
  assert.equal(c.startPreview.fps, 2);
  assert.equal(c.heartbeatSeconds, core.PREVIEW_HEARTBEAT_SECONDS);
  assert.equal(await core.markPreviewReady(pool, pcs.p1, id), true);
  c = await cmd(pcs.p1, id);
  assert.equal(c.startPreview, undefined, 'already serving');
  assert.equal(c.heartbeatSeconds, core.PREVIEW_HEARTBEAT_SECONDS);
  const hb = await core.previewHeartbeat(pool, r.viewId, alice, { playing: [id] }, settings());
  assert.equal(hb.stop, false);
  assert.deepEqual(hb.cards.map((x) => [x.status, x.agentReady]), [['live', true]]);

  await core.stopPreviewView(pool, r.viewId, alice);
  c = await cmd(pcs.p1, id);
  assert.deepEqual(c, { stopPreview: { previewId: id } }, 'the agent tears its stream down');
  assert.deepEqual(await cmd(pcs.p1, null), {}, 'nothing left');
  assert.deepEqual((await previewsOf(r.viewId)).map((p) => [p.status, p.end_reason]), [['ended', 'page_closed']]);
  assert.equal((await core.previewHeartbeat(pool, r.viewId, alice, {}, settings())).stop, true);
});

test('page switch: the next page ends every stream of the previous one (no leaks), also without an explicit stop', async () => {
  const page1 = [pcs.p1, pcs.p2, pcs.p3, pcs.p4, pcs.p5, pcs.p6, pcs.p7, pcs.p8, pcs.p9];
  const r1 = await start(alice, page1);
  assert.equal(r1.cards.filter((c) => c.state === 'starting').length, 9);
  const r2 = await start(alice, [pcs.p10, pcs.p11]); // the client's stop got lost: starting the next page still cleans up
  assert.ok((await previewsOf(r1.viewId)).every((p) => p.status !== 'requested' && p.status !== 'live' && p.end_reason === 'replaced'));
  for (const id of page1) assert.deepEqual(await cmd(id), {}, 'no agent on page 1 is told to stream');
  assert.ok((await cmd(pcs.p10)).startPreview);
  const { rows: [{ n }] } = await pool.query(`SELECT COUNT(*)::int AS n FROM monitoring.live_preview_views WHERE admin_username = $1 AND ended_at IS NULL`, [alice.username]);
  assert.equal(n, 1, 'one open page per admin');
  // Rapid switching back and forth leaves exactly one open page and only its streams.
  await start(alice, page1);
  const r4 = await start(alice, [pcs.p10, pcs.p11]);
  const { rows: active } = await pool.query(`SELECT view_id FROM monitoring.live_previews WHERE status IN ('requested', 'live')`);
  assert.ok(active.length === 2 && active.every((a) => a.view_id === r4.viewId));
  await core.stopPreviewView(pool, r4.viewId, alice);
});

test('rapid switching: a start older than the open page (arriving late) is refused and changes nothing', async () => {
  const s = (ids, seq) => core.startPreviewView(pool, null, alice, ids, { settings: settings(), getViewerConfig: fakeViewer, seq });
  const newer = await s([pcs.p2], 200);
  await assert.rejects(s([pcs.p1], 100), { statusCode: 409 });
  assert.ok((await cmd(pcs.p2)).startPreview, 'the newer page keeps streaming');
  assert.deepEqual(await cmd(pcs.p1), {}, 'the stale page started nothing');
  const next = await s([pcs.p3], 300);
  assert.deepEqual(await cmd(pcs.p2), {}, 'and the next page still replaces it');
  await core.stopPreviewView(pool, newer.viewId, alice);
  await core.stopPreviewView(pool, next.viewId, alice);
});

test('another admin: a PC already streaming to a card shows "busy"; stop / heartbeat only by the owner', async () => {
  const r = await start(alice, [pcs.p1, pcs.p2]);
  const rb = await start(bob, [pcs.p2, pcs.p3]);
  assert.deepEqual(rb.cards.map((c) => c.state), ['busy', 'starting']);
  await assert.rejects(core.stopPreviewView(pool, r.viewId, bob), { statusCode: 403 });
  await assert.rejects(core.previewHeartbeat(pool, r.viewId, bob, {}, settings()), { statusCode: 403 });
  await core.stopPreviewView(pool, r.viewId, alice);
  await core.stopPreviewView(pool, rb.viewId, bob);
});

test('limit on streams at once (all admins)', async () => {
  const r = await start(alice, [pcs.p1, pcs.p2, pcs.p3], { maxTotal: 2 });
  assert.deepEqual(r.cards.map((c) => c.state), ['starting', 'starting', 'limit']);
  await core.stopPreviewView(pool, r.viewId, alice);
});

test('sweeper: a page that stopped sending heartbeats is closed; a card the PC never answered fails', async () => {
  const r = await start(alice, [pcs.p1, pcs.p2]);
  await pool.query(`UPDATE monitoring.live_previews SET requested_at = NOW() - interval '2 minutes' WHERE view_id = $1 AND device_id = $2`, [r.viewId, pcs.p2]);
  let s = await core.sweepPreviews(pool);
  assert.equal(s.noAgent, 1);
  assert.deepEqual(await cmd(pcs.p2), {}, 'the failed card is not started any more');
  await pool.query(`UPDATE monitoring.live_preview_views SET last_seen_at = NOW() - interval '1 minute' WHERE id = $1`, [r.viewId]);
  s = await core.sweepPreviews(pool);
  assert.equal(s.views, 1);
  assert.deepEqual(await cmd(pcs.p1), {});
  const hb = await core.previewHeartbeat(pool, r.viewId, alice, {}, settings());
  assert.deepEqual([hb.stop, hb.reason], [true, 'viewer_gone']);
});

test('daily limit per admin: counted per page (not per card); refused when used up; a running page is stopped', async () => {
  await pool.query(`UPDATE monitoring.live_preview_views SET ended_at = started_at`); // forget earlier tests' time
  const r = await start(alice, [pcs.p1, pcs.p2, pcs.p3], { dailyCapSeconds: 600 });
  // 5 minutes on one page with 3 cards = 5 minutes, not 15.
  await pool.query(`UPDATE monitoring.live_preview_views SET started_at = NOW() - interval '5 minutes' WHERE id = $1`, [r.viewId]);
  const hb = await core.previewHeartbeat(pool, r.viewId, alice, {}, settings({ dailyCapSeconds: 600 }));
  assert.ok(hb.remainingSeconds > 290 && hb.remainingSeconds <= 300, `remaining ${hb.remainingSeconds}`);
  const out = await core.previewHeartbeat(pool, r.viewId, alice, {}, settings({ dailyCapSeconds: 200 }));
  assert.deepEqual([out.stop, out.reason], [true, 'daily_cap']);
  await assert.rejects(start(alice, [pcs.p1], { dailyCapSeconds: 200 }), { statusCode: 429 });
  const rb = await start(bob, [pcs.p1], { dailyCapSeconds: 200 }); // per admin
  assert.equal(rb.cards[0].state, 'starting');
  await core.stopPreviewView(pool, rb.viewId, bob);
  await assert.rejects(start(alice, [pcs.p1], { enabled: false }), { statusCode: 503 });
});

test('independent of full live view: both run on the same PC, each with its own command and channel', async () => {
  const full = await core.startLiveSession(pool, null, pcs.p5, alice, {
    settings: { ...core.liveSettings({}) },
    getViewerConfig: async (ch, id) => ({ channel: ch, clientId: id, signalingUrl: 'wss://example.invalid/', iceServers: [] }),
  });
  assert.equal(full.viewer.channel, pcs.p5, 'full live view keeps the device channel');
  const r = await start(alice, [pcs.p5]);
  assert.equal(r.cards[0].state, 'starting', 'a full live view does not block the card');
  const liveCmd = await core.liveCommandForAgent(pool, null, pcs.p5, null, { getMasterConfig: async () => ({ signalingUrl: 'wss://x/full', iceServers: [] }) });
  const merged = core.mergeAgentCommands(liveCmd, await cmd(pcs.p5));
  assert.equal(merged.startLive.sessionId, full.session.id);
  assert.equal(merged.startPreview.previewId, r.cards[0].previewId);
  assert.equal(merged.startLive.fps, core.liveSettings({}).fps, 'full live view keeps its own encoder settings');
  assert.equal(merged.startPreview.fps, 2);
  // Closing the cards leaves the full live view running, and the other way round.
  await core.stopPreviewView(pool, r.viewId, alice);
  const after1 = core.mergeAgentCommands(await core.liveCommandForAgent(pool, null, pcs.p5, full.session.id, {}), await cmd(pcs.p5, r.cards[0].previewId));
  assert.equal(after1.stopLive, undefined);
  assert.deepEqual(after1.stopPreview, { previewId: r.cards[0].previewId });
  await core.stopLiveSession(pool, full.session.id, alice);
  const r2 = await start(alice, [pcs.p5]);
  assert.equal(r2.cards[0].state, 'starting', 'ending full live view does not touch cards');
  await core.stopPreviewView(pool, r2.viewId, alice);
});

test('settings: on/off and the per-admin limit come from env (Settings page)', () => {
  assert.deepEqual(core.previewSettings({}).enabled, true);
  assert.equal(core.previewSettings({ LIVE_PREVIEW_ENABLED: 'false' }).enabled, false);
  assert.equal(core.previewSettings({ LIVE_PREVIEW_DAILY_CAP_MINUTES: '60' }).dailyCapSeconds, 3600);
  assert.equal(core.previewSettings({ LIVE_PREVIEW_FPS: '99' }).fps, 5, 'clamped: thumbnails stay cheap');
  assert.equal(crypto.randomUUID().length, 36);
});

// Signaling server: tokens, KVS-compatible routing between one master (the PC) and its viewers (the panel).
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { WebSocket } from 'ws';
import { createSignalingServer, signToken, verifyToken } from '../server.js';

const SECRET = 'test-secret-test-secret-test-secret-123';
const quiet = { log() {} };
let s;
let base;

before(async () => {
  s = createSignalingServer({ secret: SECRET, maxViewers: 2, log: quiet });
  await new Promise((r) => s.server.listen(0, '127.0.0.1', r));
  base = `ws://127.0.0.1:${s.server.address().port}/signal?token=`;
});
after(() => s.close());

const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64');
/** Open a socket and collect its messages; resolves once open (or rejects with the HTTP status). */
function connect(token) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(base + encodeURIComponent(token));
    ws.inbox = [];
    ws.on('message', (d) => ws.inbox.push(JSON.parse(d.toString())));
    ws.on('open', () => resolve(ws));
    ws.on('unexpected-response', (req, res) => reject(new Error(`HTTP ${res.statusCode}`)));
    ws.on('error', reject);
  });
}
const next = async (ws, n = 1, ms = 2000) => {
  const until = Date.now() + ms;
  while (ws.inbox.length < n && Date.now() < until) await new Promise((r) => setTimeout(r, 10));
  return ws.inbox.splice(0, n);
};
const closed = (ws) => new Promise((r) => (ws.readyState === ws.CLOSED ? r() : ws.once('close', r)));

const master = (c, o) => signToken({ channel: c, role: 'MASTER', ...o }, SECRET);
const viewer = (c, id, o) => signToken({ channel: c, role: 'VIEWER', clientId: id, ...o }, SECRET);

test('tokens: signature, expiry, roles', () => {
  assert.deepEqual(verifyToken(master('dev-1'), SECRET), { channel: 'dev-1', role: 'MASTER', clientId: null });
  assert.deepEqual(verifyToken(viewer('dev-1', 'v1'), SECRET), { channel: 'dev-1', role: 'VIEWER', clientId: 'v1' });
  assert.equal(verifyToken(master('dev-1'), 'another-secret-another-secret-another'), null, 'wrong secret');
  assert.equal(verifyToken(signToken({ channel: 'dev-1', role: 'MASTER', ttlSeconds: -1 }, SECRET), SECRET), null, 'expired');
  const [body, sig] = viewer('dev-1', 'v1').split('.');
  const forged = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(body, 'base64url')), c: 'dev-2' })).toString('base64url');
  assert.equal(verifyToken(`${forged}.${sig}`, SECRET), null, 'tampered channel');
  assert.equal(verifyToken('garbage', SECRET), null);
});

test('refuses a bad token before upgrading', async () => {
  await assert.rejects(connect('nope.nope'), /HTTP 403/);
  await assert.rejects(connect(signToken({ channel: 'x', role: 'MASTER', ttlSeconds: -5 }, SECRET)), /HTTP 403/);
});

test('viewer offer -> master (with senderClientId); master answer -> that viewer only', async () => {
  const m = await connect(master('dev-a'));
  const v1 = await connect(viewer('dev-a', 'sess-1'));
  const v2 = await connect(viewer('dev-a', 'sess-2'));
  v1.send(JSON.stringify({ action: 'SDP_OFFER', messagePayload: b64({ type: 'offer', sdp: 'o1' }) }));
  const [offer] = await next(m);
  assert.equal(offer.messageType, 'SDP_OFFER');
  assert.equal(offer.senderClientId, 'sess-1');
  assert.deepEqual(JSON.parse(Buffer.from(offer.messagePayload, 'base64')), { type: 'offer', sdp: 'o1' });

  m.send(JSON.stringify({ action: 'SDP_ANSWER', recipientClientId: 'sess-1', messagePayload: b64({ type: 'answer', sdp: 'a1' }), correlationId: 'SDP_ANSWER-1' }));
  m.send(JSON.stringify({ action: 'ICE_CANDIDATE', recipientClientId: 'sess-1', messagePayload: b64({ candidate: 'c' }) }));
  const got = await next(v1, 2);
  assert.deepEqual(got.map((x) => x.messageType), ['SDP_ANSWER', 'ICE_CANDIDATE']);
  assert.equal(v2.inbox.length, 0, 'the other viewer gets nothing');
  [m, v1, v2].forEach((w) => w.close());
});

test('viewer messages sent before the master connects are delivered when it does', async () => {
  const v = await connect(viewer('dev-b', 'sess-b'));
  v.send(JSON.stringify({ action: 'SDP_OFFER', messagePayload: b64({ sdp: 'early' }) }));
  v.send(JSON.stringify({ action: 'ICE_CANDIDATE', messagePayload: b64({ candidate: 'early' }) }));
  await new Promise((r) => setTimeout(r, 50));
  const m = await connect(master('dev-b'));
  const got = await next(m, 2);
  assert.deepEqual(got.map((x) => x.messageType), ['SDP_OFFER', 'ICE_CANDIDATE']);
  [m, v].forEach((w) => w.close());
});

test('unknown recipient / bad action -> STATUS_RESPONSE (only with a correlationId)', async () => {
  const m = await connect(master('dev-c'));
  m.send(JSON.stringify({ action: 'SDP_ANSWER', recipientClientId: 'gone', messagePayload: b64({}), correlationId: 'c-1' }));
  const [r] = await next(m);
  assert.equal(r.messageType, 'STATUS_RESPONSE');
  assert.equal(r.statusResponse.correlationId, 'c-1');
  assert.equal(r.statusResponse.statusCode, '400');
  m.send(JSON.stringify({ action: 'SDP_ANSWER', recipientClientId: 'gone', messagePayload: b64({}) }));
  const v = await connect(viewer('dev-c', 'sess-c'));
  v.send(JSON.stringify({ action: 'SDP_ANSWER', messagePayload: b64({}), correlationId: 'c-2' }));
  const [bad] = await next(v);
  assert.equal(bad.statusResponse.correlationId, 'c-2');
  assert.equal(m.inbox.length, 0, 'nothing reached the master');
  [m, v].forEach((w) => w.close());
});

test('a reconnecting master replaces the old one; viewer limit per channel', async () => {
  const m1 = await connect(master('dev-d'));
  const m2 = await connect(master('dev-d'));
  await closed(m1);
  const v1 = await connect(viewer('dev-d', 's1'));
  const v2 = await connect(viewer('dev-d', 's2'));
  await assert.rejects(connect(viewer('dev-d', 's3')), /HTTP 429/);
  const v1b = await connect(viewer('dev-d', 's1')); // same viewer id may reconnect
  await closed(v1);
  v1b.send(JSON.stringify({ action: 'SDP_OFFER', messagePayload: b64({}) }));
  const [o] = await next(m2);
  assert.equal(o.senderClientId, 's1');
  [m2, v2, v1b].forEach((w) => w.close());
});

test('a PC has two independent channels: full live view (<id>) and its card preview (<id>.p)', async () => {
  const id = '11111111-2222-3333-4444-555555555555';
  const full = await connect(master(id));
  const card = await connect(master(`${id}.p`));
  const vFull = await connect(viewer(id, 'live-session'));
  const vCard = await connect(viewer(`${id}.p`, 'card-preview'));
  vCard.send(JSON.stringify({ action: 'SDP_OFFER', messagePayload: b64({ sdp: 'card' }) }));
  vFull.send(JSON.stringify({ action: 'SDP_OFFER', messagePayload: b64({ sdp: 'full' }) }));
  const [toCard] = await next(card);
  const [toFull] = await next(full);
  assert.equal(JSON.parse(Buffer.from(toCard.messagePayload, 'base64')).sdp, 'card');
  assert.equal(JSON.parse(Buffer.from(toFull.messagePayload, 'base64')).sdp, 'full');
  card.close(); // closing the card stream leaves full live view connected
  await closed(card);
  vFull.send(JSON.stringify({ action: 'ICE_CANDIDATE', messagePayload: b64({ c: 1 }) }));
  assert.equal((await next(full))[0].messageType, 'ICE_CANDIDATE');
  [full, vFull, vCard].forEach((w) => w.close());
});

test('channels are kept apart, and forgotten when empty', async () => {
  const mA = await connect(master('dev-e'));
  const mB = await connect(master('dev-f'));
  const v = await connect(viewer('dev-e', 'sess-e'));
  v.send(JSON.stringify({ action: 'SDP_OFFER', messagePayload: b64({}) }));
  await next(mA);
  assert.equal(mB.inbox.length, 0);
  [mA, mB, v].forEach((w) => w.close());
  await Promise.all([mA, mB, v].map(closed));
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(s.channels.has('dev-e') || s.channels.has('dev-f'), false);
});

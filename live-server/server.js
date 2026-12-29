// Samarveer Monitoring - self-hosted WebRTC signaling for live view (replaces Amazon KVS signaling).
//
// Speaks the same WebSocket message format as KVS WebRTC signaling (SINGLE_MASTER channels), so the agent's
// publisher and the panel's viewer page work unchanged; only the URL they are given differs.
//   Viewer -> server: { action: 'SDP_OFFER' | 'ICE_CANDIDATE', messagePayload: base64(JSON), correlationId? }
//   Master -> server: { action: 'SDP_ANSWER' | 'ICE_CANDIDATE', recipientClientId, messagePayload, correlationId? }
//   Server -> master: { messageType, messagePayload, senderClientId }      (from a viewer)
//   Server -> viewer: { messageType, messagePayload }                      (from the master)
//   Server -> sender: { messageType: 'STATUS_RESPONSE', statusResponse: { correlationId, errorType, statusCode, description } }
//
// Who may connect is decided by the monitoring server: it hands out short-lived signed URLs
//   wss://<host>/signal?token=<base64url(JSON {c: channel, r: 'm'|'v', id: viewerClientId, exp})>.<base64url(HMAC-SHA256)>
// signed with LIVE_SIGNALING_SECRET (shared by both). exp only limits when a connection may START (like a
// presigned KVS URL); an open connection lasts until either side closes it. One channel per PC (its device id).
//
// Env: PORT (8080), LIVE_SIGNALING_SECRET (required, >= 32 chars), MAX_VIEWERS_PER_CHANNEL (10).
// Holds no data on disk and logs no message contents (SDP/ICE), only connects and disconnects.

import crypto from 'node:crypto';
import http from 'node:http';
import { pathToFileURL } from 'node:url';
import { WebSocketServer } from 'ws';

const MAX_MESSAGE_BYTES = 64 * 1024;
const PENDING_TTL_MS = 60000;         // viewer messages sent before the master is connected (like KVS's message TTL)
const MAX_PENDING = 50;
const PING_MS = 30000;
const RATE_WINDOW_MS = 10000;
const RATE_MAX = 300;                 // messages per connection per window (ICE trickle is a few dozen)
const VIEWER_ACTIONS = new Set(['SDP_OFFER', 'ICE_CANDIDATE']);
const MASTER_ACTIONS = new Set(['SDP_OFFER', 'SDP_ANSWER', 'ICE_CANDIDATE']);
const CLIENT_ID = /^[A-Za-z0-9._:-]{1,128}$/;

/** Verify a signed connect token; returns { channel, role: 'MASTER' | 'VIEWER', clientId } or null. */
export function verifyToken(token, secret, now = Date.now()) {
  if (typeof token !== 'string' || token.length > 2048) return null;
  const dot = token.indexOf('.');
  if (dot < 1) return null;
  const body = token.slice(0, dot);
  const sig = Buffer.from(token.slice(dot + 1), 'base64url');
  const expected = crypto.createHmac('sha256', secret).update(body).digest();
  if (sig.length !== expected.length || !crypto.timingSafeEqual(sig, expected)) return null;
  let p;
  try { p = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')); } catch { return null; }
  if (!p || typeof p.c !== 'string' || !CLIENT_ID.test(p.c) || !(Number(p.exp) * 1000 >= now)) return null;
  if (p.r === 'm') return { channel: p.c, role: 'MASTER', clientId: null };
  if (p.r === 'v' && typeof p.id === 'string' && CLIENT_ID.test(p.id)) return { channel: p.c, role: 'VIEWER', clientId: p.id };
  return null;
}

/** Same format, for tests and tools (the monitoring server has its own copy in server-core/src/liveSelf.js). */
export function signToken({ channel, role, clientId = null, ttlSeconds = 300 }, secret, now = Date.now()) {
  const body = Buffer.from(JSON.stringify({ c: channel, r: role === 'MASTER' ? 'm' : 'v', ...(clientId ? { id: clientId } : {}), exp: Math.floor(now / 1000) + ttlSeconds })).toString('base64url');
  return `${body}.${crypto.createHmac('sha256', secret).update(body).digest('base64url')}`;
}

export function createSignalingServer({ secret, maxViewers = 10, log = console } = {}) {
  if (!secret || secret.length < 32) throw new Error('LIVE_SIGNALING_SECRET must be set (at least 32 characters)');
  /** channel -> { master: ws | null, viewers: Map<clientId, ws>, pending: [{ at, text }] } */
  const channels = new Map();
  const channel = (id) => {
    let ch = channels.get(id);
    if (!ch) { ch = { master: null, viewers: new Map(), pending: [] }; channels.set(id, ch); }
    return ch;
  };
  const forget = (id) => {
    const ch = channels.get(id);
    if (ch && !ch.master && ch.viewers.size === 0) channels.delete(id);
  };
  const send = (ws, obj) => { if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(obj)); };
  const status = (ws, correlationId, statusCode, errorType, description) => {
    if (correlationId) send(ws, { messageType: 'STATUS_RESPONSE', statusResponse: { correlationId, errorType, statusCode: String(statusCode), description } });
  };

  const server = http.createServer((req, res) => {
    if (req.url === '/health') {
      res.writeHead(200, { 'content-type': 'text/plain' });
      res.end('ok');
      return;
    }
    res.writeHead(404);
    res.end();
  });
  const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_MESSAGE_BYTES });

  server.on('upgrade', (req, socket, head) => {
    const url = new URL(req.url, 'http://x');
    const who = url.pathname === '/signal' ? verifyToken(url.searchParams.get('token'), secret) : null;
    if (!who) {
      socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
      return;
    }
    const ch = channel(who.channel);
    if (who.role === 'VIEWER' && !ch.viewers.has(who.clientId) && ch.viewers.size >= maxViewers) {
      socket.end('HTTP/1.1 429 Too Many Requests\r\nConnection: close\r\n\r\n');
      forget(who.channel);
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => attach(ws, who));
  });

  function attach(ws, who) {
    const ch = channel(who.channel);
    const tag = `${who.channel.slice(0, 8)} ${who.role === 'MASTER' ? 'master' : `viewer ${who.clientId.slice(0, 8)}`}`;
    // One master per channel and one connection per viewer id: a reconnect replaces the old socket.
    const old = who.role === 'MASTER' ? ch.master : ch.viewers.get(who.clientId);
    if (old) old.close(4000, 'replaced by a new connection');
    if (who.role === 'MASTER') ch.master = ws; else ch.viewers.set(who.clientId, ws);
    log.log(`[signal] ${tag} connected`);

    if (who.role === 'MASTER' && ch.pending.length) {
      const fresh = ch.pending.filter((m) => Date.now() - m.at < PENDING_TTL_MS);
      ch.pending = [];
      for (const m of fresh) if (ws.readyState === ws.OPEN) ws.send(m.text);
    }

    ws.isAlive = true;
    ws.on('pong', () => { ws.isAlive = true; });
    let windowStart = Date.now();
    let count = 0;

    ws.on('message', (data, isBinary) => {
      if (Date.now() - windowStart > RATE_WINDOW_MS) { windowStart = Date.now(); count = 0; }
      if (++count > RATE_MAX) { ws.close(4008, 'too many messages'); return; }
      if (isBinary) return;
      let m;
      try { m = JSON.parse(data.toString('utf8')); } catch { return; }
      if (!m || typeof m !== 'object') return;
      const { action, messagePayload, correlationId } = m;
      if (typeof messagePayload !== 'string') { status(ws, correlationId, 400, 'InvalidArgumentException', 'messagePayload is required'); return; }

      if (who.role === 'VIEWER') {
        if (!VIEWER_ACTIONS.has(action)) { status(ws, correlationId, 400, 'InvalidArgumentException', `unsupported action ${action}`); return; }
        const text = JSON.stringify({ messageType: action, messagePayload, senderClientId: who.clientId });
        if (ch.master && ch.master.readyState === ch.master.OPEN) ch.master.send(text);
        else {
          ch.pending = ch.pending.filter((p) => Date.now() - p.at < PENDING_TTL_MS).slice(-(MAX_PENDING - 1));
          ch.pending.push({ at: Date.now(), text });
        }
        return;
      }

      if (!MASTER_ACTIONS.has(action)) { status(ws, correlationId, 400, 'InvalidArgumentException', `unsupported action ${action}`); return; }
      const viewer = typeof m.recipientClientId === 'string' ? ch.viewers.get(m.recipientClientId) : null;
      if (!viewer || viewer.readyState !== viewer.OPEN) {
        status(ws, correlationId, 400, 'InvalidArgumentException', 'recipient is not connected');
        return;
      }
      send(viewer, { messageType: action, messagePayload });
    });

    ws.on('close', () => {
      if (who.role === 'MASTER') { if (ch.master === ws) ch.master = null; }
      else if (ch.viewers.get(who.clientId) === ws) ch.viewers.delete(who.clientId);
      log.log(`[signal] ${tag} disconnected`);
      forget(who.channel);
    });
    ws.on('error', () => {});
  }

  // Drop connections that stopped answering pings (a PC that went to sleep, a closed laptop lid).
  const pinger = setInterval(() => {
    for (const ws of wss.clients) {
      if (!ws.isAlive) { ws.terminate(); continue; }
      ws.isAlive = false;
      try { ws.ping(); } catch { /* closing */ }
    }
  }, PING_MS);
  pinger.unref();

  return {
    server,
    channels,
    close: () => new Promise((resolve) => {
      clearInterval(pinger);
      for (const ws of wss.clients) ws.terminate();
      wss.close(() => server.close(() => resolve()));
    }),
  };
}

// Run as a program (not when imported by the tests).
if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const port = Number(process.env.PORT || 8080);
  const s = createSignalingServer({ secret: process.env.LIVE_SIGNALING_SECRET, maxViewers: Number(process.env.MAX_VIEWERS_PER_CHANNEL || 10) });
  s.server.listen(port, () => console.log(`[signal] listening on :${port}`));
  const stop = () => { s.close().then(() => process.exit(0)); };
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
}

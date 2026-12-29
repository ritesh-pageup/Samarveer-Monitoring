import crypto from 'node:crypto';
import { HttpError, notFound } from './errors.js';
import { connectionConfig, createKvsClient, ensureChannel } from './kvs.js';

/**
 * Where live view connects: the self-hosted signaling + TURN server (live-server/ and coturn on a VPS) or Amazon
 * KVS. Both speak the same signaling message format, so the agent and the viewer page don't care which; they get
 * { signalingUrl, iceServers } and connect.
 *
 * LIVE_PROVIDER=self|kvs (default: self when LIVE_SIGNALING_URL is set, else kvs).
 * Self-hosted:
 *   LIVE_SIGNALING_URL     wss://live.example.com/signal
 *   LIVE_SIGNALING_SECRET  shared with the signaling server (>= 32 chars): signs the connect tokens
 *   LIVE_TURN_SECRET       coturn's static-auth-secret (TURN REST API credentials)
 *   LIVE_TURN_HOST         default: the signaling URL's host
 *   LIVE_TURN_PORT / LIVE_TURNS_PORT  coturn's ports (default 3478 / 5349; a second, dev coturn on the same VPS uses others)
 *   LIVE_TURN_TTL_SECONDS  TURN credential lifetime (default 12 h: coturn re-checks it when a relay is refreshed,
 *                          so it must outlast the longest live session)
 *
 * provider: { name, channel(pool, deviceId, kind) -> channel id, master(channel), viewer(channel, clientId) }
 *   kind 'live' (full live view, default) or 'preview' (the Devices page card stream): separate channels, so the two
 *   never share a master connection on the PC.
 */
export function liveProviderName(env = process.env) {
  const p = (env.LIVE_PROVIDER || '').toLowerCase();
  if (p === 'self' || p === 'kvs') return p;
  return env.LIVE_SIGNALING_URL ? 'self' : 'kvs';
}

export function createLiveProvider(env = process.env) {
  try {
    return liveProviderName(env) === 'self' ? selfProvider(env) : kvsProvider(env);
  } catch (err) {
    // A configuration mistake must not take the whole panel down: only live view refuses, saying why.
    const fail = async () => { throw new HttpError(503, `Live view is not configured: ${err.message}`); };
    return { name: 'unconfigured', error: err.message, channel: fail, master: fail, viewer: fail };
  }
}

// ---- self-hosted --------------------------------------------------------------------------------------------

const CONNECT_SECONDS = 300; // a signed URL must be used within 5 min (like a presigned KVS URL)

/** Connect token for live-server: base64url(JSON {c, r, id?, exp}) + '.' + base64url(HMAC-SHA256). Keep in step with live-server/server.js. */
export function signSignalingToken({ channel, role, clientId = null, ttlSeconds = CONNECT_SECONDS }, secret, now = Date.now()) {
  const body = Buffer.from(JSON.stringify({ c: channel, r: role === 'MASTER' ? 'm' : 'v', ...(clientId ? { id: clientId } : {}), exp: Math.floor(now / 1000) + ttlSeconds })).toString('base64url');
  return `${body}.${crypto.createHmac('sha256', secret).update(body).digest('base64url')}`;
}

/** coturn "TURN REST API" credentials (use-auth-secret): username = expiry:id, password = base64(HMAC-SHA1(secret, username)). */
export function turnCredentials(secret, id, ttlSeconds, now = Date.now()) {
  const username = `${Math.floor(now / 1000) + ttlSeconds}:${id}`;
  return { username, credential: crypto.createHmac('sha1', secret).update(username).digest('base64') };
}

export function selfIceServers(env, id, now = Date.now()) {
  const host = env.LIVE_TURN_HOST || new URL(env.LIVE_SIGNALING_URL).hostname;
  const ttl = Number(env.LIVE_TURN_TTL_SECONDS || 43200);
  const port = Number(env.LIVE_TURN_PORT || 3478);
  const tlsPort = Number(env.LIVE_TURNS_PORT || 5349);
  const { username, credential } = turnCredentials(env.LIVE_TURN_SECRET, id, ttl, now);
  return [
    { urls: [`stun:${host}:${port}`] },
    // UDP first (best for video); TCP, and TLS for networks that block UDP.
    { urls: [`turn:${host}:${port}?transport=udp`, `turn:${host}:${port}?transport=tcp`, `turns:${host}:${tlsPort}?transport=tcp`], username, credential },
  ];
}

/** What is wrong with the self-hosted settings, or null. Also used by config.js at start-up. */
export function selfConfigProblem(env) {
  const missing = ['LIVE_SIGNALING_URL', 'LIVE_SIGNALING_SECRET', 'LIVE_TURN_SECRET'].filter((k) => !env[k]);
  if (missing.length) return `self-hosted live view needs ${missing.join(', ')}`;
  let url;
  try { url = new URL(env.LIVE_SIGNALING_URL); } catch { return 'LIVE_SIGNALING_URL is not a valid URL'; }
  if (url.protocol !== 'wss:' && url.protocol !== 'ws:') return 'LIVE_SIGNALING_URL must start with wss://';
  if (env.LIVE_SIGNALING_SECRET.length < 32) return 'LIVE_SIGNALING_SECRET must be at least 32 characters';
  if (env.LIVE_TURN_SECRET.length < 16) return 'LIVE_TURN_SECRET must be at least 16 characters';
  return null;
}

function selfProvider(env) {
  const base = env.LIVE_SIGNALING_URL;
  const secret = env.LIVE_SIGNALING_SECRET;
  const problem = selfConfigProblem(env);
  if (problem) throw new Error(problem);
  const config = (channel, role, clientId) => {
    const token = signSignalingToken({ channel, role, clientId }, secret);
    return {
      role, channel, clientId,
      signalingUrl: `${base}${base.includes('?') ? '&' : '?'}token=${encodeURIComponent(token)}`,
      iceServers: selfIceServers(env, clientId || `master-${channel.slice(0, 8)}`),
      expiresInSeconds: CONNECT_SECONDS,
    };
  };
  return {
    name: 'self',
    // One channel per PC and kind: its device id, "<id>.p" for card previews (nothing to create).
    async channel(pool, deviceId, kind = 'live') {
      const { rowCount } = await pool.query('SELECT 1 FROM monitoring.devices WHERE id = $1', [deviceId]);
      if (!rowCount) throw notFound('Device not found');
      return kind === 'preview' ? `${deviceId}.p` : deviceId;
    },
    master: async (channel) => config(channel, 'MASTER', null),
    viewer: async (channel, clientId) => config(channel, 'VIEWER', clientId),
  };
}

// ---- Amazon KVS (the original setup) ------------------------------------------------------------------------

function kvsProvider(env) {
  const kvs = createKvsClient(env);
  const prefix = env.KVS_CHANNEL_PREFIX || 'monitoring';
  const previewArns = new Map();
  return {
    name: 'kvs',
    kvs,
    /** The device's KVS signaling channel ARN, created on first use and remembered on the device row (previews: in memory). */
    async channel(pool, deviceId, kind = 'live') {
      const { rows: [d] } = await pool.query('SELECT kvs_channel_arn FROM monitoring.devices WHERE id = $1', [deviceId]);
      if (!d) throw notFound('Device not found');
      if (kind === 'preview') {
        if (!previewArns.has(deviceId)) previewArns.set(deviceId, await ensureChannel(kvs, `${prefix}-${deviceId}-p`));
        return previewArns.get(deviceId);
      }
      if (d.kvs_channel_arn) return d.kvs_channel_arn;
      const arn = await ensureChannel(kvs, `${prefix}-${deviceId}`);
      await pool.query('UPDATE monitoring.devices SET kvs_channel_arn = $2 WHERE id = $1', [deviceId, arn]);
      return arn;
    },
    master: (arn) => connectionConfig(kvs, arn, 'MASTER'),
    viewer: (arn, clientId) => connectionConfig(kvs, arn, 'VIEWER', clientId),
  };
}

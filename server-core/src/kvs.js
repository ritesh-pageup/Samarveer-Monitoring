import {
  ChannelProtocol, ChannelRole, CreateSignalingChannelCommand, DescribeSignalingChannelCommand,
  GetSignalingChannelEndpointCommand, KinesisVideoClient, ResourceNotFoundException,
} from '@aws-sdk/client-kinesis-video';
import { GetIceServerConfigCommand, KinesisVideoSignalingClient } from '@aws-sdk/client-kinesis-video-signaling';
import { Hash } from '@smithy/hash-node';
import { HttpRequest } from '@smithy/protocol-http';
import { SignatureV4 } from '@smithy/signature-v4';

/**
 * Amazon Kinesis Video Streams WebRTC, server side only. The server holds the AWS credentials; agents and
 * browsers only ever get SHORT-LIVED PRESIGNED WebSocket URLs (SigV4, like the official KVS SDKs build)
 * plus ICE server config, so no AWS keys reach a PC or a browser.
 */
export function createKvsClient(env = process.env) {
  return new KinesisVideoClient({
    region: env.KVS_REGION || env.AWS_REGION || 'ap-south-1',
    // Optional named profile just for KVS (local dev, where AWS_ACCESS_KEY_ID points at LocalStack). With an
    // explicit profile the SDK ignores the AWS_* key env vars. Production: unset, use the server's IAM role.
    ...(env.KVS_AWS_PROFILE ? { profile: env.KVS_AWS_PROFILE } : {}),
  });
}

/** One channel per device: <prefix>-<deviceId>. Creates it if missing; returns its ARN. */
export async function ensureChannel(kvs, channelName) {
  try {
    const r = await kvs.send(new DescribeSignalingChannelCommand({ ChannelName: channelName }));
    return r.ChannelInfo.ChannelARN;
  } catch (err) {
    if (!(err instanceof ResourceNotFoundException || err?.name === 'ResourceNotFoundException')) throw err;
  }
  const r = await kvs.send(new CreateSignalingChannelCommand({
    ChannelName: channelName,
    ChannelType: 'SINGLE_MASTER',
    SingleMasterConfiguration: { MessageTtlSeconds: 60 },
    Tags: [{ Key: 'app', Value: 'samarveer-monitoring' }],
  }));
  return r.ChannelARN;
}

const endpointCache = new Map(); // `${arn}|${role}` -> { at, value }

/** { WSS, HTTPS } endpoints for a role (MASTER | VIEWER). Cached 10 min. */
export async function channelEndpoints(kvs, channelArn, role) {
  const key = `${channelArn}|${role}`;
  const hit = endpointCache.get(key);
  if (hit && Date.now() - hit.at < 600000) return hit.value;
  const r = await kvs.send(new GetSignalingChannelEndpointCommand({
    ChannelARN: channelArn,
    SingleMasterChannelEndpointConfiguration: { Protocols: [ChannelProtocol.WSS, ChannelProtocol.HTTPS], Role: role },
  }));
  const value = Object.fromEntries(r.ResourceEndpointList.map((e) => [e.Protocol, e.ResourceEndpoint]));
  endpointCache.set(key, { at: Date.now(), value });
  return value;
}

/** STUN + KVS TURN servers (TURN credentials are short-lived, ~5 min, so fetch per connection). */
export async function iceServers(kvs, channelArn, httpsEndpoint, clientId, region) {
  const signaling = new KinesisVideoSignalingClient({ region, endpoint: httpsEndpoint, credentials: kvs.config.credentials });
  const r = await signaling.send(new GetIceServerConfigCommand({ ChannelARN: channelArn, ClientId: clientId, Service: 'TURN' }));
  return [
    { urls: [`stun:stun.kinesisvideo.${region}.amazonaws.com:443`] },
    ...(r.IceServerList || []).map((s) => ({ urls: s.Uris, username: s.Username, credential: s.Password, ttl: s.Ttl })),
  ];
}

// SigV4 signatures are refused when the signing time is more than ~5 min off AWS's clock. Server clocks
// drift (a dev PC here was 4.5 min fast), so measure the offset from AWS's own Date header and sign with
// AWS time. Re-measured every 10 minutes.
let clockOffsetMs = 0;
let offsetCheckedAt = 0;
export async function awsClockOffsetMs(region) {
  if (Date.now() - offsetCheckedAt < 600000) return clockOffsetMs;
  try {
    const t0 = Date.now();
    const res = await fetch(`https://kinesisvideo.${region}.amazonaws.com/`, { method: 'HEAD', signal: AbortSignal.timeout(5000) });
    const awsNow = Date.parse(res.headers.get('date') || '');
    if (!Number.isNaN(awsNow)) clockOffsetMs = awsNow - (t0 + Date.now()) / 2;
    offsetCheckedAt = Date.now();
    if (Math.abs(clockOffsetMs) > 60000) console.warn(`[kvs] server clock is ${Math.round(-clockOffsetMs / 1000)} s off AWS time; signing with AWS time`);
  } catch {
    // keep the last known offset
  }
  return clockOffsetMs;
}

/** SigV4-presigned wss:// URL (ConnectAsMaster: no clientId; ConnectAsViewer: clientId required). */
export async function presignWss(kvs, wssEndpoint, channelArn, clientId, region, expiresIn = 300) {
  const url = new URL(wssEndpoint);
  const signer = new SignatureV4({ service: 'kinesisvideo', region, credentials: kvs.config.credentials, sha256: Hash.bind(null, 'sha256') });
  const query = { 'X-Amz-ChannelARN': channelArn };
  if (clientId) query['X-Amz-ClientId'] = clientId;
  const signed = await signer.presign(new HttpRequest({
    protocol: 'wss:', method: 'GET', hostname: url.hostname, path: url.pathname || '/', query, headers: { host: url.hostname },
  }), { expiresIn, signingDate: new Date(Date.now() + await awsClockOffsetMs(region)) });
  const qs = new URLSearchParams(signed.query).toString();
  return `wss://${url.hostname}${url.pathname || '/'}?${qs}`;
}

/** Everything a peer needs to connect: presigned URL + ICE servers. role: 'MASTER' | 'VIEWER'. */
export async function connectionConfig(kvs, channelArn, role, clientId = null) {
  const region = await kvs.config.region();
  const ep = await channelEndpoints(kvs, channelArn, role === 'MASTER' ? ChannelRole.MASTER : ChannelRole.VIEWER);
  const [url, ice] = await Promise.all([
    presignWss(kvs, ep.WSS, channelArn, role === 'VIEWER' ? clientId : null, region),
    iceServers(kvs, channelArn, ep.HTTPS, clientId || `master-${Date.now()}`, region),
  ]);
  return { role, channelArn, region, clientId, signalingUrl: url, wssEndpoint: ep.WSS, iceServers: ice, expiresInSeconds: 300 };
}

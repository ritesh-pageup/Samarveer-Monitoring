// Checks admin-web's production configuration and AWS access with ITS OWN credentials, before going live.
// Never prints secrets. Run from server-core with the env file of admin-web:
//   node --env-file=../admin-web/.env.production.local scripts/aws-preflight.mjs
// What it does (side effects listed so they can be cleaned up):
//   1. the same start-up configuration check the server runs (as NODE_ENV=production)
//   2. SQS: sends ONE message {"preflight":true} (the consumer drops it as malformed); prints its MessageId
//   3. S3: uploads ONE object preflight/<uuid>.txt through a presigned PUT, reads it back through a presigned
//      GET, then checks that DeleteObject is DENIED (least privilege); prints the key to delete
//   4. KVS: DescribeSignalingChannel on a channel that doesn't exist (proves the permission, creates nothing)
//   5. clock: difference between this PC's clock and AWS time (signed URLs break when it is large)
import crypto from 'node:crypto';
import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { SendMessageCommand } from '@aws-sdk/client-sqs';
import { DescribeSignalingChannelCommand } from '@aws-sdk/client-kinesis-video';
import { checkEnv } from '../src/config.js';
import { createSqsClient } from '../src/queue.js';
import { createS3Client } from '../src/screenshots.js';
import { awsClockOffsetMs, createKvsClient } from '../src/kvs.js';

let failed = 0;
const ok = (name, detail = '') => console.log(`[PASS] ${name}${detail ? ` - ${detail}` : ''}`);
const bad = (name, detail = '') => { failed += 1; console.log(`[FAIL] ${name}${detail ? ` - ${detail}` : ''}`); };
const why = (err) => `${err.name || 'Error'}: ${(err.message || '').slice(0, 160)}`;

// 1. configuration
const { errors, warnings } = checkEnv('admin-web', { ...process.env, NODE_ENV: 'production' });
for (const w of warnings) console.log(`[WARN] config: ${w}`);
if (errors.length) for (const e of errors) bad('config', e); else ok('configuration check (as production)');
console.log(`[INFO] AWS credentials from: ${process.env.AWS_ACCESS_KEY_ID ? `access key …${process.env.AWS_ACCESS_KEY_ID.slice(-4)}` : 'default chain (profile / role)'}`);

// 2. SQS send
try {
  const sqs = createSqsClient();
  const r = await sqs.send(new SendMessageCommand({ QueueUrl: process.env.SQS_QUEUE_URL, MessageBody: JSON.stringify({ preflight: true, at: new Date().toISOString() }) }));
  ok('SQS SendMessage', `MessageId ${r.MessageId}`);
} catch (err) { bad('SQS SendMessage', why(err)); }

// 3. S3 presigned PUT / GET, DeleteObject must be denied
const bucket = process.env.S3_BUCKET;
const key = `preflight/${crypto.randomUUID()}.txt`;
const s3 = createS3Client();
try {
  const body = `preflight ${new Date().toISOString()}`;
  const putUrl = await getSignedUrl(s3, new PutObjectCommand({ Bucket: bucket, Key: key, ContentType: 'text/plain' }), { expiresIn: 120 });
  const put = await fetch(putUrl, { method: 'PUT', headers: { 'Content-Type': 'text/plain' }, body });
  if (!put.ok) throw new Error(`PUT HTTP ${put.status}: ${(await put.text()).slice(0, 160)}`);
  ok('S3 presigned upload (what agents do)', `key ${key}`);
  const getUrl = await getSignedUrl(s3, new GetObjectCommand({ Bucket: bucket, Key: key }), { expiresIn: 120 });
  const get = await fetch(getUrl);
  if (get.ok && (await get.text()) === body) ok('S3 presigned view (what the panel does)');
  else bad('S3 presigned view', `HTTP ${get.status}`);
  try {
    await s3.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
    bad('least privilege: admin-web must NOT delete screenshots', 'DeleteObject was allowed');
  } catch (err) {
    if (err.name === 'AccessDenied' || err.$metadata?.httpStatusCode === 403) ok('least privilege: admin-web cannot delete screenshots');
    else bad('DeleteObject check', why(err));
  }
} catch (err) { bad('S3 presigned upload', why(err)); }

// 4. KVS permission without creating anything
try {
  const kvs = createKvsClient();
  await kvs.send(new DescribeSignalingChannelCommand({ ChannelName: `${process.env.KVS_CHANNEL_PREFIX || 'monitoring'}-preflight-does-not-exist` }));
  ok('KVS DescribeSignalingChannel');
} catch (err) {
  if (err.name === 'ResourceNotFoundException') ok('KVS live-view permission', 'allowed (test channel does not exist, nothing created)');
  else bad('KVS live-view permission', why(err));
}

// 5. clock
try {
  const off = await awsClockOffsetMs(process.env.KVS_REGION || process.env.AWS_REGION);
  const s = Math.round(off / 1000);
  const msg = `this PC is ${Math.abs(s)} s ${s > 0 ? 'behind' : 'ahead of'} AWS`;
  if (Math.abs(s) > 240) console.log(`[WARN] clock: ${msg}. The server corrects live-view URLs, but turn on NTP time sync on the server.`);
  else ok('clock', msg);
} catch (err) { console.log(`[WARN] clock check failed: ${why(err)}`); }

console.log(failed ? `\n${failed} check(s) FAILED` : '\nall checks passed');
console.log(`cleanup: S3 object ${bucket}/${key} and the {"preflight":true} SQS message (admin-web's key may not delete them)`);
process.exitCode = failed ? 1 : 0;

import 'server-only';
import { createLiveProvider, createPool, createS3Client, createSqsClient, HttpError } from '@monitoring/core';

// One pool / SQS client per server process (survives dev hot reloads via globalThis).
const g = globalThis;
export const pool = (g.__monPool ??= createPool());
export const sqs = (g.__monSqs ??= process.env.SQS_QUEUE_URL ? createSqsClient() : null);
export const s3 = (g.__monS3 ??= createS3Client());
// Live view: the self-hosted signaling + TURN server (LIVE_SIGNALING_URL) or Amazon KVS. Either way this server
// signs short-lived connect URLs for agents and browsers; no secret reaches a PC or a browser.
export const live = (g.__monLive ??= createLiveProvider());

export function screenshotBucket() {
  const bucket = process.env.S3_BUCKET;
  if (!bucket) throw new HttpError(503, 'Screenshot storage is not configured (S3_BUCKET)');
  return bucket;
}

const MAX_BODY_BYTES = 256 * 1024;

export async function readJson(request) {
  const len = Number(request.headers.get('content-length') || 0);
  if (len > MAX_BODY_BYTES) throw new HttpError(413, 'Request body too large');
  const text = await request.text();
  if (text.length > MAX_BODY_BYTES) throw new HttpError(413, 'Request body too large');
  try {
    return JSON.parse(text);
  } catch {
    throw new HttpError(400, 'Body must be valid JSON');
  }
}

/** Run a route body and map thrown errors to the same { success, message } envelope Samarveer uses. */
export async function handle(fn) {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof HttpError || err.statusCode) {
      return Response.json({ success: false, message: err.message }, { status: err.statusCode });
    }
    console.error('[admin-web] unhandled', err);
    return Response.json({ success: false, message: 'Internal server error' }, { status: 500 });
  }
}

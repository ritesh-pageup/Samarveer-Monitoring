// Phase 2 integration test: Postgres + LocalStack S3 (docker-compose.dev.yml).
// Requires TEST_DATABASE_URL and TEST_S3_ENDPOINT (e.g. http://localhost:54566).
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { CreateBucketCommand, HeadObjectCommand } from '@aws-sdk/client-s3';
import * as core from '../src/index.js';
import { setupDb } from './helpers.js';

const endpoint = process.env.TEST_S3_ENDPOINT;
if (!endpoint) throw new Error('Set TEST_S3_ENDPOINT (LocalStack)');
process.env.AWS_ACCESS_KEY_ID ||= 'test';
process.env.AWS_SECRET_ACCESS_KEY ||= 'test';
const s3 = core.createS3Client({ S3_ENDPOINT: endpoint, AWS_REGION: 'ap-south-1' });
const bucket = `test-shots-${Date.now()}`;

let admin, pool, empA, empB, deviceId, sessionId;

before(async () => {
  ({ admin, pool, empA, empB } = await setupDb());
  await s3.send(new CreateBucketCommand({ Bucket: bucket, CreateBucketConfiguration: { LocationConstraint: 'ap-south-1' } }));
  ({ deviceId } = await core.registerDevice(pool, {
    machineGuid: 'guid-shot', machineName: 'PC-SHOT', employeeId: empA,
  }));
  sessionId = crypto.randomUUID();
});
after(async () => { await pool.end(); await admin.end(); });

const minsAgo = (m) => new Date(Date.now() - m * 60000).toISOString();

/** Same steps as the agent: presign, PUT bytes, then send the screenshot event. */
async function uploadAndRecord(capturedAt, bytes = Buffer.from('fake-jpeg-bytes')) {
  const id = crypto.randomUUID();
  const p = await core.presignScreenshotUpload(s3, bucket, deviceId, { screenshotId: id, capturedAt, bytes: bytes.length });
  const put = await fetch(p.uploadUrl, { method: 'PUT', headers: p.headers, body: bytes });
  assert.equal(put.status, 200, await put.text());
  const events = core.parseEventBatch({ events: [{ eventId: id, type: 'screenshot', at: capturedAt, sessionId,
    data: { bytes: bytes.length, width: 1280, height: 720 } }] });
  const r = await core.applyEvents(pool, deviceId, events);
  return { id, key: p.key, r, events };
}

test('settings come from env with a 60 s floor', () => {
  assert.equal(core.screenshotSettings({}).screenshotIntervalSeconds, 120);
  assert.equal(core.screenshotSettings({ SCREENSHOT_INTERVAL_SECONDS: '10' }).screenshotIntervalSeconds, 60);
  assert.equal(core.screenshotSettings({ SCREENSHOTS_ENABLED: 'false' }).screenshotsEnabled, false);
});

test('key is derived from device, UTC time and id', () => {
  const id = crypto.randomUUID();
  assert.equal(core.screenshotKey('dev', '2026-12-04T13:57:05.123+05:30', id), `dev/2026-12-04/08-27-05_${id}.jpg`);
});

test('presign validates input', async () => {
  const ok = { screenshotId: crypto.randomUUID(), capturedAt: minsAgo(1), bytes: 1000 };
  await assert.rejects(core.presignScreenshotUpload(s3, bucket, deviceId, { ...ok, screenshotId: 'x' }), { statusCode: 400 });
  await assert.rejects(core.presignScreenshotUpload(s3, bucket, deviceId, { ...ok, bytes: 0 }), { statusCode: 400 });
  await assert.rejects(core.presignScreenshotUpload(s3, bucket, deviceId, { ...ok, bytes: 4 * 1024 * 1024 }), { statusCode: 400 });
  await assert.rejects(core.presignScreenshotUpload(s3, bucket, deviceId, { ...ok, capturedAt: minsAgo(25 * 60) }), /retention/);
  await assert.rejects(core.presignScreenshotUpload(s3, bucket, deviceId, { ...ok, capturedAt: minsAgo(-60) }), /future/);
  const p = await core.presignScreenshotUpload(s3, bucket, deviceId, ok);
  assert.ok(p.key.startsWith(`${deviceId}/`));
  assert.match(p.uploadUrl, /X-Amz-Signature=/);
});

test('upload + event creates one row, idempotently, mapped to the employee at capture time', async () => {
  const { id, key, r, events } = await uploadAndRecord(minsAgo(2));
  assert.equal(r.inserted, 1);
  assert.equal((await core.applyEvents(pool, deviceId, events)).inserted, 0, 'redelivery is a no-op');
  const row = (await pool.query('SELECT * FROM monitoring.screenshots WHERE id=$1', [id])).rows[0];
  assert.equal(row.s3_key, key);
  assert.equal(row.employee_id, empA);
  assert.equal(row.width, 1280);
  // Not written to activity_events.
  assert.equal((await pool.query('SELECT 1 FROM monitoring.activity_events WHERE event_id=$1', [id])).rowCount, 0);
  await s3.send(new HeadObjectCommand({ Bucket: bucket, Key: key }));
});

test('gallery lists by employee/device/time and signs view URLs', async () => {
  await core.registerDevice(pool, { machineGuid: 'guid-shot', machineName: 'PC-SHOT', employeeId: empB }); // re-map
  const { id: idB } = await uploadAndRecord(minsAgo(1));
  const forB = await core.listScreenshots(pool, { employeeId: empB });
  assert.deepEqual(forB.map((s) => s.id), [idB]);
  const forA = await core.listScreenshots(pool, { employeeId: empA });
  assert.equal(forA.length, 1, 'older capture stays with the employee mapped at the time');
  assert.equal((await core.listScreenshots(pool, { deviceId })).length, 2);
  assert.equal((await core.listScreenshots(pool, { from: minsAgo(1.5) })).length, 1);
  const emps = await core.listScreenshotEmployees(pool);
  assert.deepEqual(emps.map((e) => e.name).sort(), ['Asha Verma', 'Ravi Kumar']);
  const url = await core.presignScreenshotView(s3, bucket, forB[0].s3_key);
  const get = await fetch(url);
  assert.equal(get.status, 200);
  assert.equal(await get.text(), 'fake-jpeg-bytes');
});

test('purge deletes expired objects and rows; expired events are ignored', async () => {
  const { id, key } = await uploadAndRecord(minsAgo(3));
  await pool.query(`UPDATE monitoring.screenshots SET captured_at = NOW() - interval '25 hours' WHERE id=$1`, [id]);
  assert.ok(!(await core.listScreenshots(pool, {})).some((s) => s.id === id), 'hidden from gallery at once');
  assert.equal(await core.purgeExpiredScreenshots(pool, s3, bucket), 1);
  assert.equal((await pool.query('SELECT 1 FROM monitoring.screenshots WHERE id=$1', [id])).rowCount, 0);
  await assert.rejects(s3.send(new HeadObjectCommand({ Bucket: bucket, Key: key })), { name: 'NotFound' });
  assert.equal(await core.purgeExpiredScreenshots(pool, s3, bucket), 0);

  const late = core.parseEventBatch({ events: [{ eventId: crypto.randomUUID(), type: 'screenshot', at: minsAgo(25 * 60), sessionId }] });
  assert.equal((await core.applyEvents(pool, deviceId, late)).inserted, 0);
});

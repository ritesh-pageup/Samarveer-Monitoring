import { DeleteObjectsCommand, GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { badRequest } from './errors.js';
import { isoDate, uuid } from './validate.js';

export const RETENTION_HOURS = 24;
export const MAX_SCREENSHOT_BYTES = 3 * 1024 * 1024;
const PUT_URL_TTL_SECONDS = 300;
const GET_URL_TTL_SECONDS = 900;
/** Agent clocks drift (we saw minutes in testing): accept captures up to this far "in the future". */
const MAX_CLOCK_AHEAD_MS = 15 * 60 * 1000;

/**
 * Screenshot settings sent to agents in the heartbeat response, from env so they can be changed without
 * redeploying agents. Interval is clamped to the plan's floor of 1 minute.
 */
/** Everything an agent is told in the heartbeat response. */
export function agentSettings(env = process.env) {
  const idle = Number(env.IDLE_THRESHOLD_SECONDS || 120);
  return {
    ...screenshotSettings(env),
    // No input for this long = idle (plan default 2 min). Floor 30 s so brief pauses don't count.
    idleThresholdSeconds: Math.max(30, Number.isFinite(idle) ? Math.round(idle) : 120),
  };
}

export function screenshotSettings(env = process.env) {
  const interval = Number(env.SCREENSHOT_INTERVAL_SECONDS || 120);
  return {
    screenshotsEnabled: (env.SCREENSHOTS_ENABLED ?? 'true') !== 'false',
    screenshotIntervalSeconds: Math.max(60, Number.isFinite(interval) ? Math.round(interval) : 120),
    screenshotMaxWidth: Math.min(3840, Math.max(640, Number(env.SCREENSHOT_MAX_WIDTH || 1280))),
    screenshotJpegQuality: Math.min(95, Math.max(30, Number(env.SCREENSHOT_JPEG_QUALITY || 70))),
  };
}

export function createS3Client(env = process.env) {
  return new S3Client({
    region: env.AWS_REGION || 'ap-south-1',
    // SDK >= 3.729 adds a CRC32 checksum to every PutObject by default; in a pre-signed URL that is the checksum
    // of an empty body, so the agent's real upload would be rejected. Only send checksums when S3 requires them.
    requestChecksumCalculation: 'WHEN_REQUIRED',
    responseChecksumValidation: 'WHEN_REQUIRED',
    ...(env.S3_ENDPOINT ? { endpoint: env.S3_ENDPOINT, forcePathStyle: true } : {}),
  });
}

/**
 * S3 key for a screenshot: <deviceId>/<yyyy-mm-dd>/<HH-MM-ss>_<id>.jpg (UTC). Always derived on the server
 * from the authenticated device id, so a device can never write or claim another device's objects.
 */
export function screenshotKey(deviceId, capturedAt, screenshotId) {
  const iso = new Date(capturedAt).toISOString(); // 2026-12-04T08:27:05.394Z
  return `${deviceId}/${iso.slice(0, 10)}/${iso.slice(11, 19).replaceAll(':', '-')}_${screenshotId}.jpg`;
}

function checkCapturedAt(capturedAt, now = Date.now()) {
  const t = capturedAt.getTime();
  if (t > now + MAX_CLOCK_AHEAD_MS) throw badRequest('capturedAt is in the future');
  if (t < now - RETENTION_HOURS * 3600 * 1000) throw badRequest('capturedAt is older than the retention window');
}

/**
 * POST /api/agent/screenshots/presign body: { screenshotId, capturedAt, bytes }.
 * Returns a short-lived PUT URL for exactly this key, content type and size.
 */
export async function presignScreenshotUpload(s3, bucket, deviceId, body) {
  const screenshotId = uuid(body, 'screenshotId', { required: true });
  const capturedAt = isoDate(body, 'capturedAt', { required: true });
  checkCapturedAt(capturedAt);
  const bytes = Number(body?.bytes);
  if (!Number.isInteger(bytes) || bytes <= 0 || bytes > MAX_SCREENSHOT_BYTES) {
    throw badRequest(`bytes must be an integer between 1 and ${MAX_SCREENSHOT_BYTES}`);
  }
  const key = screenshotKey(deviceId, capturedAt, screenshotId);
  const uploadUrl = await getSignedUrl(
    s3,
    new PutObjectCommand({ Bucket: bucket, Key: key, ContentType: 'image/jpeg', ContentLength: bytes }),
    // Sign the size and type so the URL can't be used to upload anything else.
    { expiresIn: PUT_URL_TTL_SECONDS, signableHeaders: new Set(['content-type', 'content-length']) }
  );
  return { uploadUrl, key, expiresIn: PUT_URL_TTL_SECONDS, headers: { 'Content-Type': 'image/jpeg' } };
}

/**
 * Store the screenshot row for a 'screenshot' agent event (sent after the PUT succeeded). Idempotent on the
 * screenshot id (= event id). Captures already past retention are skipped. Runs inside applyEvents' transaction.
 */
export async function recordScreenshot(db, deviceId, e) {
  const capturedAt = new Date(e.at);
  if (capturedAt.getTime() < Date.now() - RETENTION_HOURS * 3600 * 1000) return false;
  const int = (v) => (Number.isInteger(v) && v >= 0 && v < 2 ** 31 ? v : null);
  const res = await db.query(
    `INSERT INTO monitoring.screenshots (id, device_id, employee_id, session_id, s3_key, captured_at, bytes, width, height)
     VALUES ($1, $2,
             COALESCE(
               (SELECT employee_id FROM monitoring.device_assignments
                 WHERE device_id = $2 AND valid_from <= $5 AND (valid_to IS NULL OR valid_to > $5)
                 ORDER BY valid_from DESC LIMIT 1),
               (SELECT employee_id FROM monitoring.device_assignments WHERE device_id = $2 AND valid_to IS NULL)),
             $3, $4, $5, $6, $7, $8)
     ON CONFLICT (id) DO NOTHING`,
    [e.eventId, deviceId, e.sessionId, screenshotKey(deviceId, e.at, e.eventId), e.at,
      int(e.data?.bytes), int(e.data?.width), int(e.data?.height)]
  );
  return res.rowCount > 0;
}

/**
 * Delete screenshots whose captured_at is past retention: S3 objects first, then rows (so a failed S3 call
 * leaves the rows to retry). Up to `batch` per call; loop until it returns 0. Returns the number purged.
 */
export async function purgeExpiredScreenshots(pool, s3, bucket, { batch = 1000 } = {}) {
  const { rows } = await pool.query(
    `SELECT id, s3_key FROM monitoring.screenshots
      WHERE captured_at < NOW() - make_interval(hours => $1)
      ORDER BY captured_at LIMIT $2`,
    [RETENTION_HOURS, batch]
  );
  if (rows.length === 0) return 0;
  const res = await s3.send(new DeleteObjectsCommand({
    Bucket: bucket,
    Delete: { Objects: rows.map((r) => ({ Key: r.s3_key })), Quiet: true },
  }));
  const failed = new Set((res.Errors || []).map((er) => er.Key));
  const done = rows.filter((r) => !failed.has(r.s3_key)).map((r) => r.id);
  if (failed.size) console.warn(`[purge] ${failed.size} S3 deletes failed; will retry`);
  if (done.length) await pool.query('DELETE FROM monitoring.screenshots WHERE id = ANY($1::uuid[])', [done]);
  return done.length;
}

/** Gallery query: newest first, only inside the retention window. Filters are optional. */
export async function listScreenshots(pool, { employeeId, deviceId, from, to, before, limit = 60 } = {}) {
  const { rows } = await pool.query(
    `SELECT s.id, s.s3_key, s.captured_at, s.width, s.height, s.bytes,
            d.id AS device_id, d.machine_name, e.id AS employee_id, e.name AS employee_name, e.employee_no
       FROM monitoring.screenshots s
       JOIN monitoring.devices d ON d.id = s.device_id
       LEFT JOIN public.employees e ON e.id = s.employee_id
      WHERE s.captured_at >= NOW() - make_interval(hours => $1)
        AND ($2::uuid IS NULL OR s.employee_id = $2)
        AND ($3::uuid IS NULL OR s.device_id = $3)
        AND ($4::timestamptz IS NULL OR s.captured_at >= $4)
        AND ($5::timestamptz IS NULL OR s.captured_at < $5)
        AND ($6::timestamptz IS NULL OR s.captured_at < $6)
      ORDER BY s.captured_at DESC, s.id
      LIMIT $7`,
    [RETENTION_HOURS, employeeId || null, deviceId || null, from || null, to || null, before || null, Math.min(limit, 200)]
  );
  return rows;
}

/** Employees that have screenshots in the window, for the gallery filter. */
export async function listScreenshotEmployees(pool) {
  const { rows } = await pool.query(
    `SELECT e.id, e.name, e.employee_no, COUNT(*)::int AS count
       FROM monitoring.screenshots s JOIN public.employees e ON e.id = s.employee_id
      WHERE s.captured_at >= NOW() - make_interval(hours => $1)
      GROUP BY e.id, e.name, e.employee_no ORDER BY e.name`,
    [RETENTION_HOURS]
  );
  return rows;
}

/** Short-lived GET URL for the panel; the bucket itself stays private. */
export function presignScreenshotView(s3, bucket, key) {
  return getSignedUrl(s3, new GetObjectCommand({ Bucket: bucket, Key: key }), { expiresIn: GET_URL_TTL_SECONDS });
}

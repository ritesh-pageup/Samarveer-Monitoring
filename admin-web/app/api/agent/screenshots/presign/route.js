import { authenticateDevice, HttpError, presignScreenshotUpload } from '@monitoring/core';
import { handle, pool, readJson, s3, screenshotBucket } from '@/lib/server';

export const dynamic = 'force-dynamic';

/**
 * POST /api/agent/screenshots/presign  (Authorization: Bearer <deviceToken>)
 * Body { screenshotId, capturedAt, bytes } -> { uploadUrl, key, expiresIn, headers }
 * The agent PUTs the JPEG to uploadUrl (no AWS credentials on the PC), then sends a 'screenshot' event
 * with eventId = screenshotId and at = capturedAt; the consumer writes the row.
 * 409 while the PC has no employee: until an admin assigns it, a PC reports status only (no screenshots).
 */
export async function POST(request) {
  return handle(async () => {
    const device = await authenticateDevice(pool, request.headers.get('authorization'));
    if (!device.assigned) throw new HttpError(409, 'This PC is not assigned to an employee yet: screenshots are off');
    const result = await presignScreenshotUpload(s3, screenshotBucket(), device.id, await readJson(request));
    return Response.json({ success: true, data: result });
  });
}

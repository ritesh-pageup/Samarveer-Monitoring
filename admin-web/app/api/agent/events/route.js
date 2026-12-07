import { applyEvents, authenticateDevice, enqueueEvents, parseEventBatch } from '@monitoring/core';
import { handle, pool, readJson, sqs } from '@/lib/server';

export const dynamic = 'force-dynamic';

/**
 * POST /api/agent/events  (Authorization: Bearer <deviceToken>)
 * Body { events: [{ eventId, type, at, sessionId, data? }] }, up to 100.
 * Validated here, then queued to SQS for the consumer. The device id comes from the token, so a device
 * can only write its own events. The agent holds no AWS credentials.
 * INGEST_MODE=direct (local dev without SQS) writes straight to Postgres instead.
 */
export async function POST(request) {
  return handle(async () => {
    const device = await authenticateDevice(pool, request.headers.get('authorization'));
    const events = parseEventBatch(await readJson(request));
    if (sqs) {
      await enqueueEvents(sqs, process.env.SQS_QUEUE_URL, device.id, events);
    } else if (process.env.INGEST_MODE === 'direct') {
      await applyEvents(pool, device.id, events);
    } else {
      throw Object.assign(new Error('Event ingestion is not configured'), { statusCode: 503 });
    }
    return Response.json({ success: true, data: { accepted: events.length } }, { status: 202 });
  });
}

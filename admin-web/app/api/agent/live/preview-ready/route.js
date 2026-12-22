import { authenticateDevice, markPreviewReady } from '@monitoring/core';
import { handle, pool, readJson } from '@/lib/server';

export const dynamic = 'force-dynamic';

/**
 * POST /api/agent/live/preview-ready { previewId }  (Authorization: Bearer <deviceToken>)
 * The agent is connected to its card-preview channel as master; the card's viewer may now send its offer.
 */
export async function POST(request) {
  return handle(async () => {
    const device = await authenticateDevice(pool, request.headers.get('authorization'));
    const body = await readJson(request);
    const ok = await markPreviewReady(pool, device.id, String(body?.previewId || ''));
    return Response.json({ success: ok, data: { ready: ok } }, { status: ok ? 200 : 409 });
  });
}

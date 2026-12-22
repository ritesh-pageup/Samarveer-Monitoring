import { authenticateDevice, markAgentReady } from '@monitoring/core';
import { handle, pool, readJson } from '@/lib/server';

export const dynamic = 'force-dynamic';

/**
 * POST /api/agent/live/ready { sessionId }  (Authorization: Bearer <deviceToken>)
 * The agent is connected to its signaling channel as master for this session; the viewer may now send its offer.
 */
export async function POST(request) {
  return handle(async () => {
    const device = await authenticateDevice(pool, request.headers.get('authorization'));
    const body = await readJson(request);
    const ok = await markAgentReady(pool, device.id, String(body?.sessionId || ''));
    return Response.json({ success: ok, data: { ready: ok } }, { status: ok ? 200 : 409 });
  });
}

import { previewHeartbeat } from '@monitoring/core';
import { adminOr401 } from '@/lib/adminApi';
import { handle, pool, readJson } from '@/lib/server';

export const dynamic = 'force-dynamic';

/**
 * POST /api/live/preview/heartbeat { viewId, playing: previewId[] }  (~every 10 s while the page is open)
 * -> { stop, reason?, remainingSeconds, cards: [{ previewId, deviceId, status, agentReady, endReason }] }
 */
export async function POST(request) {
  return handle(async () => {
    const { admin, error } = await adminOr401();
    if (error) return error;
    const body = await readJson(request);
    return Response.json({ success: true, data: await previewHeartbeat(pool, String(body?.viewId || ''), admin, { playing: body?.playing }) });
  });
}

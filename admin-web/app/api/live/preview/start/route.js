import { startPreviewView } from '@monitoring/core';
import { adminOr401 } from '@/lib/adminApi';
import { handle, live, pool, readJson } from '@/lib/server';

export const dynamic = 'force-dynamic';

/**
 * POST /api/live/preview/start { deviceIds: uuid[] (the page's cards, in order, at most 9), seq?: number (increasing per page) }
 * -> { viewId, remainingSeconds, encoder: { maxWidth, fps, targetKbps },
 *      cards: [{ deviceId, state: 'starting' | 'offline' | 'unassigned' | 'disabled' | 'unavailable' | 'update_agent' | 'busy' | 'limit',
 *               previewId?, viewer?: { signalingUrl, iceServers } }] }
 * Ends this admin's previous card view (page switch). 409 when a newer page already started (late request);
 * 429 when today's card limit is used up; 503 when turned off.
 */
export async function POST(request) {
  return handle(async () => {
    const { admin, error } = await adminOr401();
    if (error) return error;
    const body = await readJson(request);
    return Response.json({ success: true, data: await startPreviewView(pool, live, admin, body?.deviceIds ?? [], { seq: body?.seq ?? null }) });
  });
}

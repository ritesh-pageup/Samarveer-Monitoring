import { updatePreviewView } from '@monitoring/core';
import { adminOr401 } from '@/lib/adminApi';
import { handle, live, pool, readJson } from '@/lib/server';

export const dynamic = 'force-dynamic';

/**
 * POST /api/live/preview/update { viewId, deviceIds: uuid[] (the page's cards now, at most 9) }
 * -> { viewId, cards: [{ deviceId, state: 'kept' | 'starting' | 'offline' | ..., previewId?, viewer? }] }
 *  | { stop: true, reason } when the view has ended (the page starts a new one).
 * Changes the open card view in place (status refresh, paging): cards that stay keep streaming.
 */
export async function POST(request) {
  return handle(async () => {
    const { admin, error } = await adminOr401();
    if (error) return error;
    const body = await readJson(request);
    return Response.json({ success: true, data: await updatePreviewView(pool, live, admin, String(body?.viewId || ''), body?.deviceIds ?? []) });
  });
}

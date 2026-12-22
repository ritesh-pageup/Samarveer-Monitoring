import { stopPreviewView } from '@monitoring/core';
import { adminOr401 } from '@/lib/adminApi';
import { handle, pool, readJson } from '@/lib/server';

export const dynamic = 'force-dynamic';

/**
 * POST /api/live/preview/stop { viewId, reason? }  (page switch / leave; also sent with navigator.sendBeacon on unload)
 * -> { stopped }
 */
export async function POST(request) {
  return handle(async () => {
    const { admin, error } = await adminOr401();
    if (error) return error;
    const body = await readJson(request);
    return Response.json({ success: true, data: await stopPreviewView(pool, String(body?.viewId || ''), admin, body?.reason || 'page_closed') });
  });
}

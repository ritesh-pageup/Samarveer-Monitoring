import { changeLiveQuality } from '@monitoring/core';
import { adminOr401 } from '@/lib/adminApi';
import { handle, pool, readJson } from '@/lib/server';

export const dynamic = 'force-dynamic';

/**
 * POST /api/live/:id/quality { quality: 'standard' | 'hq' } -> { quality, fps, targetKbps, maxWidth }
 * Switch the FPS/bitrate of an in-progress live session. The PC re-encodes at the new rate within a few seconds,
 * with no reconnect. Only the admin who owns the active session may change it.
 */
export async function POST(request, { params }) {
  return handle(async () => {
    const { admin, error } = await adminOr401();
    if (error) return error;
    const { id } = await params;
    const body = await readJson(request);
    const quality = body?.quality === 'hq' ? 'hq' : 'standard';
    return Response.json({ success: true, data: await changeLiveQuality(pool, id, admin, quality) });
  });
}

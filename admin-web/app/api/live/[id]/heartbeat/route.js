import { liveHeartbeat } from '@monitoring/core';
import { adminOr401 } from '@/lib/adminApi';
import { handle, pool, readJson } from '@/lib/server';

export const dynamic = 'force-dynamic';

/** POST /api/live/:id/heartbeat { playing } -> { stop, status, remainingSeconds } (about every 10 s) */
export async function POST(request, { params }) {
  return handle(async () => {
    const { admin, error } = await adminOr401();
    if (error) return error;
    const { id } = await params;
    const body = await readJson(request);
    return Response.json({ success: true, data: await liveHeartbeat(pool, id, admin, { playing: body?.playing === true }) });
  });
}

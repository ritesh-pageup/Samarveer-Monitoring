import { stopLiveSession } from '@monitoring/core';
import { adminOr401 } from '@/lib/adminApi';
import { handle, pool } from '@/lib/server';

export const dynamic = 'force-dynamic';

/** POST /api/live/:id/stop  (also sent with navigator.sendBeacon when the viewer tab closes) */
export async function POST(request, { params }) {
  return handle(async () => {
    const { admin, error } = await adminOr401();
    if (error) return error;
    const { id } = await params;
    const reason = new URL(request.url).searchParams.get('reason') === 'tab_closed' ? 'tab_closed' : 'admin_stop';
    const s = await stopLiveSession(pool, id, admin, reason);
    return Response.json({ success: true, data: { stopped: !!s } });
  });
}

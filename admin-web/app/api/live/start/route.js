import { startLiveSession } from '@monitoring/core';
import { adminOr401 } from '@/lib/adminApi';
import { handle, live, pool, readJson } from '@/lib/server';

export const dynamic = 'force-dynamic';

/** POST /api/live/start { deviceId, quality?: 'standard' | 'hq', screenId?: string (the browser tab) } -> { session, viewer: { signalingUrl, iceServers, ... }, remainingSeconds } */
export async function POST(request) {
  return handle(async () => {
    const { admin, error } = await adminOr401();
    if (error) return error;
    const body = await readJson(request);
    const quality = body?.quality === 'hq' ? 'hq' : 'standard'; // plan change C2
    return Response.json({ success: true, data: await startLiveSession(pool, live, String(body?.deviceId || ''), admin, { quality, screenId: body?.screenId ?? null }) });
  });
}

import { startLiveSession } from '@monitoring/core';
import { adminOr401 } from '@/lib/adminApi';
import { handle, kvs, pool, readJson } from '@/lib/server';

export const dynamic = 'force-dynamic';

/** POST /api/live/start { deviceId, quality?: 'standard' | 'hq' } -> { session, viewer: { signalingUrl, iceServers, ... }, remainingSeconds } */
export async function POST(request) {
  return handle(async () => {
    const { admin, error } = await adminOr401();
    if (error) return error;
    const body = await readJson(request);
    const quality = body?.quality === 'hq' ? 'hq' : 'standard'; // plan change C2
    return Response.json({ success: true, data: await startLiveSession(pool, kvs, String(body?.deviceId || ''), admin, { quality }) });
  });
}

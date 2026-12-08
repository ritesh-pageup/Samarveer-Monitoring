import { createUninstallCode } from '@monitoring/core';
import { handle, pool } from '@/lib/server';
import { clientIp, getAdmin } from '@/lib/session';

export const dynamic = 'force-dynamic';

/**
 * POST /api/devices/:id/uninstall-code  (signed-in admin) -> { code, expiresAt }
 * One-time code to uninstall the agent from this PC (valid 60 min, single use). Shown once; only its hash is stored.
 */
export async function POST(request, { params }) {
  return handle(async () => {
    const admin = await getAdmin();
    if (!admin) return Response.json({ success: false, message: 'Sign in first' }, { status: 401 });
    const { id } = await params;
    const result = await createUninstallCode(pool, id, { ...admin, ip: await clientIp() });
    return Response.json({ success: true, data: result }, { headers: { 'Cache-Control': 'no-store' } });
  });
}

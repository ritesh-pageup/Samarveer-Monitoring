import { verifyUninstallCode } from '@monitoring/core';
import { handle, pool, readJson } from '@/lib/server';

export const dynamic = 'force-dynamic';

/**
 * POST /api/agent/uninstall/verify  { machineGuid, code }   (the MSI's uninstall step: Setup.exe --verify-uninstall)
 * 200 -> the uninstall may go ahead (code used up, device marked uninstalled)
 * 403 -> wrong, expired or used code: the uninstall is refused (the attempt is audited; 5 wrong tries cancel the code)
 * No device token needed: the one-time code (created by an admin for this PC) is the credential, so an uninstall
 * still works if the agent's local config is broken.
 */
export async function POST(request) {
  return handle(async () => {
    const result = await verifyUninstallCode(pool, await readJson(request));
    return Response.json({ success: true, data: { deviceId: result.deviceId } });
  });
}

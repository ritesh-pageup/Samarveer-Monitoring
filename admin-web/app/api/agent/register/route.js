import { checkEnrollmentKey, registerDevice } from '@monitoring/core';
import { handle, pool, readJson } from '@/lib/server';

export const dynamic = 'force-dynamic';

/**
 * POST /api/agent/register  (Agent.Setup at install time; the service if its token is rejected)
 * Header X-Enrollment-Key: <ENROLLMENT_KEY>
 * Body { machineGuid, machineName, osVersion, agentVersion, windowsUser }
 * -> 200 { success, data: { deviceId, deviceToken, created, employee | null } }
 * Employees are assigned only by admins in the panel (Devices): an employeeId sent by an installer is ignored,
 * so a new PC starts unassigned and a re-install keeps the PC's current assignment.
 */
export async function POST(request) {
  return handle(async () => {
    checkEnrollmentKey(request.headers.get('x-enrollment-key'), process.env.ENROLLMENT_KEY);
    const { employeeId: _ignored, ...body } = (await readJson(request)) ?? {};
    const result = await registerDevice(pool, body);
    return Response.json({ success: true, message: 'Device registered', data: result });
  });
}

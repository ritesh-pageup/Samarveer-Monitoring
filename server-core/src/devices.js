import crypto from 'node:crypto';
import { withTransaction } from './db.js';
import { badRequest, notFound, unauthorized } from './errors.js';
import { str, uuid } from './validate.js';

const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');

/** Constant-time compare of the installer's enrollment key against ENROLLMENT_KEY. */
export function checkEnrollmentKey(provided, expected) {
  if (!expected) throw new Error('ENROLLMENT_KEY is not configured on the server');
  const a = Buffer.from(sha256(String(provided || '')));
  const b = Buffer.from(sha256(expected));
  if (!crypto.timingSafeEqual(a, b)) throw unauthorized('Invalid enrollment key');
}

/** Details of an active Samarveer employee, read straight from the shared database. */
export async function getEmployee(db, employeeId) {
  const { rows } = await db.query(
    `SELECT e.id, e.name, e.employee_no, e.email, e.is_active,
            d.name AS designation, b.name AS branch
       FROM public.employees e
       LEFT JOIN public.designations d ON d.id = e.designation_id
       LEFT JOIN public.branches b ON b.id = e.branch_id
      WHERE e.id = $1`,
    [employeeId]
  );
  return rows[0] || null;
}

/**
 * Register (or re-register) a device. Called by Agent.Setup at install time, and by the service if its
 * token is rejected. Keyed by machine_guid so a re-install updates the same device; the bearer token is
 * rotated every time and only its hash is stored.
 * Employees are assigned by admins in the panel, not by the installer: the HTTP route never passes an
 * employeeId, so a new PC starts unassigned (status only: no screenshots, no live view) and a re-install keeps
 * the current assignment. employeeId here is for tests / tools: if given and different, the mapping changes.
 */
export async function registerDevice(pool, body) {
  const machineGuid = str(body, 'machineGuid', { required: true, max: 64 });
  const machineName = str(body, 'machineName', { required: true });
  const osVersion = str(body, 'osVersion');
  const agentVersion = str(body, 'agentVersion', { max: 50 });
  const windowsUser = str(body, 'windowsUser');
  const employeeId = uuid(body, 'employeeId');

  return withTransaction(pool, async (db) => {
    if (employeeId) {
      const employee = await getEmployee(db, employeeId);
      if (!employee) throw notFound('Employee not found');
      if (!employee.is_active) throw badRequest('Employee is not active');
    }

    const token = crypto.randomBytes(32).toString('base64url');
    const { rows } = await db.query(
      `INSERT INTO monitoring.devices
              (machine_guid, machine_name, os_version, agent_version, windows_user, token_hash, status, last_seen)
       VALUES ($1, $2, $3, $4, $5, $6, 'online', NOW())
       ON CONFLICT (machine_guid) DO UPDATE SET
              machine_name = EXCLUDED.machine_name,
              os_version = EXCLUDED.os_version,
              agent_version = EXCLUDED.agent_version,
              windows_user = COALESCE(EXCLUDED.windows_user, monitoring.devices.windows_user),
              token_hash = EXCLUDED.token_hash,
              status = CASE WHEN monitoring.devices.status = 'disabled' THEN 'disabled' ELSE 'online' END,
              last_seen = NOW(),
              updated_at = NOW()
       RETURNING id, status, archived_at, (xmax = 0) AS created`,
      [machineGuid, machineName, osVersion, agentVersion, windowsUser, sha256(token)]
    );
    const device = rows[0];
    if (device.status === 'disabled') {
      throw unauthorized(device.archived_at
        ? 'This PC was archived in the panel: restore it in Devices > Archived & disabled, then install again'
        : 'This PC is disabled in the panel: restore it in Devices > Archived & disabled, then install again');
    }

    const current = await db.query(
      `SELECT employee_id FROM monitoring.device_assignments
        WHERE device_id = $1 AND valid_to IS NULL FOR UPDATE`,
      [device.id]
    );
    if (employeeId && current.rows[0]?.employee_id !== employeeId) {
      await db.query(
        // GREATEST: never fail the CHECK if the DB clock stepped back since the assignment was opened.
        `UPDATE monitoring.device_assignments SET valid_to = GREATEST(NOW(), valid_from)
          WHERE device_id = $1 AND valid_to IS NULL`,
        [device.id]
      );
      await db.query(
        `INSERT INTO monitoring.device_assignments (device_id, employee_id, assigned_by) VALUES ($1, $2, 'installer')`,
        [device.id, employeeId]
      );
    }
    await resolveOfflineAlert(db, device.id);

    const assignedId = employeeId ?? current.rows[0]?.employee_id ?? null;
    const employee = assignedId ? await getEmployee(db, assignedId) : null;
    return {
      deviceId: device.id,
      deviceToken: token,
      created: device.created,
      // null until an admin assigns the PC in the panel
      employee: employee && {
        id: employee.id,
        name: employee.name,
        employeeNo: employee.employee_no,
        designation: employee.designation,
        branch: employee.branch,
      },
    };
  });
}

/** Resolve "Authorization: Bearer <token>" to a device; 401 for unknown or disabled devices. */
export async function authenticateDevice(pool, authorizationHeader) {
  const m = /^Bearer\s+(\S+)$/i.exec(authorizationHeader || '');
  if (!m) throw unauthorized('Missing device token');
  const { rows } = await pool.query(
    `SELECT d.id, d.status,
            EXISTS (SELECT 1 FROM monitoring.device_assignments da WHERE da.device_id = d.id AND da.valid_to IS NULL) AS assigned
       FROM monitoring.devices d WHERE d.token_hash = $1`,
    [sha256(m[1])]
  );
  const device = rows[0];
  if (!device || device.status === 'disabled') throw unauthorized('Invalid device token');
  return device;
}

/**
 * Liveness ping (every 15 s). state 'stopping' is sent on a clean service stop/shutdown: the device goes
 * offline at once and no disconnect alert is raised, so PCs shut down at the end of the day don't alert.
 */
export async function recordHeartbeat(pool, deviceId, body = {}) {
  const windowsUser = str(body, 'windowsUser');
  const agentVersion = str(body, 'agentVersion', { max: 50 });
  // 'stopping': Windows is shutting down (normal, no alert). 'service_stopping' (agent 0.3+): the service is being
  // stopped while Windows keeps running - an upgrade, an authorized uninstall, or someone stopping/removing it.
  // The sweeper raises 'agent_stopped' if it isn't back within STOPPED_ALERT_SECONDS and wasn't an authorized uninstall.
  const shutdown = body?.state === 'stopping';
  const serviceStop = body?.state === 'service_stopping';
  await pool.query(
    `UPDATE monitoring.devices
        SET last_seen = NOW(),
            status = $2,
            windows_user = COALESCE($3, windows_user),
            agent_version = COALESCE($4, agent_version),
            stop_reason = CASE WHEN $5 THEN (CASE WHEN uninstalled_at > NOW() - INTERVAL '15 minutes' THEN 'uninstalled' ELSE 'service_stop' END)
                               ELSE NULL END,
            stopped_at = CASE WHEN $5 THEN NOW() ELSE NULL END,
            uninstalled_at = CASE WHEN $5 OR $6 THEN uninstalled_at ELSE NULL END,
            updated_at = NOW()
      WHERE id = $1 AND status <> 'disabled'`,
    [deviceId, shutdown || serviceStop ? 'offline' : 'online', windowsUser, agentVersion, serviceStop, shutdown]
  );
  if (!shutdown && !serviceStop) await resolveOfflineAlert(pool, deviceId);
}

async function resolveOfflineAlert(db, deviceId) {
  await db.query(
    `UPDATE monitoring.alerts SET resolved_at = NOW()
      WHERE device_id = $1 AND kind IN ('agent_offline', 'agent_stopped') AND resolved_at IS NULL`,
    [deviceId]
  );
}

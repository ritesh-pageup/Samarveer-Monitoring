import { withTransaction } from './db.js';
import { badRequest, notFound } from './errors.js';
import { UUID_RE } from './validate.js';

/**
 * @typedef {{ employeeId?: string|null, username: string, ip?: string|null }} Actor  the signed-in admin
 */

/** Append to monitoring.audit_log. `db` may be a pool or a transaction client. */
export async function audit(db, actor, action, { targetType = null, targetId = null, details = null } = {}) {
  await db.query(
    `INSERT INTO monitoring.audit_log (actor_employee_id, actor_username, action, target_type, target_id, details, ip)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [actor?.employeeId || null, actor?.username || null, action, targetType, targetId, details, actor?.ip || null]
  );
}

/** Every audit entry between two moments (Audit log page), newest first. */
export async function auditBetween(pool, { from, to, limit = 5000 }) {
  const { rows } = await pool.query(
    `SELECT a.*, e.name AS actor_name, d.machine_name
       FROM monitoring.audit_log a
       LEFT JOIN public.employees e ON e.id = a.actor_employee_id
       LEFT JOIN monitoring.devices d ON a.target_type = 'device' AND d.id = a.target_id
      WHERE a.at >= $1 AND a.at < $2 ORDER BY a.at DESC LIMIT $3`,
    [from, to, Math.min(limit, 20000)]
  );
  return rows;
}

export async function listAudit(pool, { limit = 200, deviceId = null } = {}) {
  const { rows } = await pool.query(
    `SELECT a.*, e.name AS actor_name, d.machine_name
       FROM monitoring.audit_log a
       LEFT JOIN public.employees e ON e.id = a.actor_employee_id
       LEFT JOIN monitoring.devices d ON a.target_type = 'device' AND d.id = a.target_id
      WHERE ($2::uuid IS NULL OR (a.target_type = 'device' AND a.target_id = $2))
      ORDER BY a.at DESC LIMIT $1`,
    [Math.min(limit, 1000), deviceId]
  );
  return rows;
}

/** Active Samarveer employees for the re-assign picker, with designation (= department). */
export async function listAssignableEmployees(pool) {
  const { rows } = await pool.query(
    `SELECT e.id, e.name, e.employee_no, d.name AS designation
       FROM public.employees e LEFT JOIN public.designations d ON d.id = e.designation_id
      WHERE e.is_active = true ORDER BY e.name, e.id`
  );
  return rows;
}

function checkUuid(v, what) {
  if (typeof v !== 'string' || !UUID_RE.test(v)) throw badRequest(`${what} must be a valid UUID`);
  return v.toLowerCase();
}

/**
 * Map a device to another employee from now on. Closes the current assignment, opens a new one, and marks
 * the device's open sessions dirty so time from now on is attributed to the new employee.
 */
export async function reassignDevice(pool, deviceId, employeeId, actor, { note = null } = {}) {
  deviceId = checkUuid(deviceId, 'deviceId');
  employeeId = checkUuid(employeeId, 'employeeId');
  return withTransaction(pool, async (db) => {
    const dev = await db.query('SELECT id, machine_name FROM monitoring.devices WHERE id = $1 FOR UPDATE', [deviceId]);
    if (!dev.rowCount) throw notFound('Device not found');
    const emp = await db.query('SELECT id, name, is_active FROM public.employees WHERE id = $1', [employeeId]);
    if (!emp.rowCount) throw notFound('Employee not found');
    if (!emp.rows[0].is_active) throw badRequest('Employee is not active');

    const cur = await db.query(
      `SELECT da.employee_id, e.name FROM monitoring.device_assignments da
         LEFT JOIN public.employees e ON e.id = da.employee_id
        WHERE da.device_id = $1 AND da.valid_to IS NULL`,
      [deviceId]
    );
    if (cur.rows[0]?.employee_id === employeeId) return { changed: false };

    await db.query(
      `UPDATE monitoring.device_assignments SET valid_to = GREATEST(NOW(), valid_from)
        WHERE device_id = $1 AND valid_to IS NULL`,
      [deviceId]
    );
    await db.query(
      `INSERT INTO monitoring.device_assignments (device_id, employee_id, assigned_by) VALUES ($1, $2, $3)`,
      [deviceId, employeeId, actor.username]
    );
    await db.query(
      'UPDATE monitoring.sessions SET dirty_at = NOW() WHERE device_id = $1 AND ended_at IS NULL',
      [deviceId]
    );
    await audit(db, actor, 'device_reassign', {
      targetType: 'device', targetId: deviceId,
      details: {
        machine: dev.rows[0].machine_name, from: cur.rows[0]?.name ?? null, to: emp.rows[0].name, toEmployeeId: employeeId,
        ...(String(note ?? '').trim() ? { note: String(note).trim().slice(0, 300) } : {}),
      },
    });
    return { changed: true };
  });
}

/**
 * Unassign a PC: it keeps reporting status (online / offline) but its time no longer goes to anyone, and screenshots
 * and live view stop, until an admin assigns it again. Audited with the optional note.
 */
export async function unassignDevice(pool, deviceId, actor, { note = null } = {}) {
  deviceId = checkUuid(deviceId, 'deviceId');
  return withTransaction(pool, async (db) => {
    const dev = await db.query('SELECT id, machine_name FROM monitoring.devices WHERE id = $1 FOR UPDATE', [deviceId]);
    if (!dev.rowCount) throw notFound('Device not found');
    const cur = await db.query(
      `UPDATE monitoring.device_assignments SET valid_to = GREATEST(NOW(), valid_from)
        WHERE device_id = $1 AND valid_to IS NULL RETURNING employee_id`,
      [deviceId]
    );
    if (!cur.rowCount) return { changed: false };
    const emp = await db.query('SELECT name FROM public.employees WHERE id = $1', [cur.rows[0].employee_id]);
    await db.query('UPDATE monitoring.sessions SET dirty_at = NOW() WHERE device_id = $1 AND ended_at IS NULL', [deviceId]);
    await audit(db, actor, 'device_unassign', {
      targetType: 'device', targetId: deviceId,
      details: {
        machine: dev.rows[0].machine_name, from: emp.rows[0]?.name ?? null, fromEmployeeId: cur.rows[0].employee_id,
        ...(String(note ?? '').trim() ? { note: String(note).trim().slice(0, 300) } : {}),
      },
    });
    return { changed: true };
  });
}

/**
 * Disable: the device's token stops working (heartbeats/events/uploads get 401) and re-registering is
 * refused, until re-enabled. Enable: back to 'offline' until its next heartbeat.
 */
export async function setDeviceDisabled(pool, deviceId, disabled, actor) {
  deviceId = checkUuid(deviceId, 'deviceId');
  return withTransaction(pool, async (db) => {
    const res = await db.query(
      `UPDATE monitoring.devices SET status = $2, updated_at = NOW()
        WHERE id = $1 AND (status = 'disabled') <> $3
        RETURNING machine_name`,
      [deviceId, disabled ? 'disabled' : 'offline', disabled]
    );
    if (!res.rowCount) {
      const exists = await db.query('SELECT 1 FROM monitoring.devices WHERE id = $1', [deviceId]);
      if (!exists.rowCount) throw notFound('Device not found');
      return { changed: false };
    }
    if (disabled) {
      await db.query(
        `UPDATE monitoring.alerts SET resolved_at = NOW() WHERE device_id = $1 AND resolved_at IS NULL`,
        [deviceId]
      );
    }
    await audit(db, actor, disabled ? 'device_disable' : 'device_enable', {
      targetType: 'device', targetId: deviceId, details: { machine: res.rows[0].machine_name },
    });
    return { changed: true };
  });
}

export async function acknowledgeAlert(pool, alertId, actor) {
  alertId = checkUuid(alertId, 'alertId');
  return withTransaction(pool, async (db) => {
    const res = await db.query(
      `UPDATE monitoring.alerts SET acknowledged_by = $2, acknowledged_at = NOW()
        WHERE id = $1 AND acknowledged_at IS NULL RETURNING device_id, message`,
      [alertId, actor.username]
    );
    if (!res.rowCount) return { changed: false };
    await audit(db, actor, 'alert_acknowledge', {
      targetType: 'alert', targetId: alertId, details: { message: res.rows[0].message },
    });
    return { changed: true };
  });
}

import crypto from 'node:crypto';
import { withTransaction } from './db.js';
import { audit } from './admin.js';
import { HttpError, notFound } from './errors.js';
import { str } from './validate.js';

// One-time uninstall codes (anti-tamper, like the "uninstall/maintenance token" of endpoint agents). An admin creates
// one per PC in the panel; the MSI's uninstall step sends it with the PC's machine GUID; only a hash is stored.
export const UNINSTALL_CODE_MINUTES = 60;
export const UNINSTALL_CODE_MAX_FAILS = 5;
const ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ'; // no 0/O, 1/I/L: easy to read out and type
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const normalize = (code) => String(code || '').toUpperCase().replace(/[^0-9A-Z]/g, '');
const hashCode = (deviceId, code) => crypto.createHash('sha256').update(`${deviceId}:${normalize(code)}`).digest('hex');

function newCode() {
  // 12 characters from a 31-letter alphabet (~59 bits), shown as XXXX-XXXX-XXXX
  let s = '';
  for (let i = 0; i < 12; i += 1) s += ALPHABET[crypto.randomInt(ALPHABET.length)];
  return `${s.slice(0, 4)}-${s.slice(4, 8)}-${s.slice(8)}`;
}

/** Create a code for a device (any earlier unused code for it stops working). Returns { code, expiresAt } once. */
export async function createUninstallCode(pool, deviceId, actor, { minutes = UNINSTALL_CODE_MINUTES } = {}) {
  if (typeof deviceId !== 'string' || !UUID_RE.test(deviceId)) throw new HttpError(400, 'Invalid device id');
  return withTransaction(pool, async (db) => {
    const dev = await db.query('SELECT id, machine_name FROM monitoring.devices WHERE id = $1', [deviceId]);
    if (!dev.rowCount) throw notFound('Device not found');
    await db.query(
      `UPDATE monitoring.uninstall_codes SET expires_at = LEAST(expires_at, NOW())
        WHERE device_id = $1 AND used_at IS NULL AND expires_at > NOW()`,
      [deviceId]
    );
    const code = newCode();
    const { rows: [row] } = await db.query(
      `INSERT INTO monitoring.uninstall_codes (device_id, code_hash, created_by, expires_at)
       VALUES ($1, $2, $3, NOW() + make_interval(mins => $4)) RETURNING expires_at`,
      [deviceId, hashCode(deviceId, code), actor.username, minutes]
    );
    await audit(db, actor, 'uninstall_code_created', {
      targetType: 'device', targetId: deviceId, details: { machine: dev.rows[0].machine_name, validMinutes: minutes },
    });
    return { code, expiresAt: row.expires_at };
  });
}

/**
 * Check a code sent by the PC's uninstall step ({ machineGuid, code }). On success the code is used up and the device
 * is marked uninstalled (its coming service stop then raises no alert). Any failure is the same 403, so the answer
 * reveals nothing; wrong tries count against the current code and cancel it after UNINSTALL_CODE_MAX_FAILS.
 */
export async function verifyUninstallCode(pool, body) {
  const machineGuid = str(body, 'machineGuid', { required: true, max: 64 });
  const code = normalize(str(body, 'code', { max: 64 }));
  const denied = () => new HttpError(403, 'Invalid or expired uninstall code: create a new one in the panel (Devices)');
  return withTransaction(pool, async (db) => {
    const dev = await db.query('SELECT id, machine_name, windows_user FROM monitoring.devices WHERE machine_guid = $1', [machineGuid]);
    if (!dev.rowCount || code.length !== 12) throw denied();
    const device = dev.rows[0];
    const { rows: [current] } = await db.query(
      `SELECT id, code_hash FROM monitoring.uninstall_codes
        WHERE device_id = $1 AND used_at IS NULL AND expires_at > NOW()
        ORDER BY created_at DESC LIMIT 1 FOR UPDATE`,
      [device.id]
    );
    const agentActor = { username: `agent@${device.machine_name}`, employeeId: null, ip: null };
    const expected = current ? Buffer.from(current.code_hash) : null;
    const given = Buffer.from(hashCode(device.id, code));
    if (!expected || expected.length !== given.length || !crypto.timingSafeEqual(expected, given)) {
      if (current) {
        await db.query(
          `UPDATE monitoring.uninstall_codes
              SET failed_attempts = failed_attempts + 1,
                  expires_at = CASE WHEN failed_attempts + 1 >= $2 THEN NOW() ELSE expires_at END
            WHERE id = $1`,
          [current.id, UNINSTALL_CODE_MAX_FAILS]
        );
      }
      await audit(db, agentActor, 'uninstall_code_rejected', {
        targetType: 'device', targetId: device.id, details: { machine: device.machine_name, windowsUser: device.windows_user },
      });
      // Committed despite the 403: the counter and the audit row must persist.
      return { ok: false };
    }
    await db.query('UPDATE monitoring.uninstall_codes SET used_at = NOW() WHERE id = $1', [current.id]);
    await db.query(`UPDATE monitoring.devices SET uninstalled_at = NOW(), updated_at = NOW() WHERE id = $1`, [device.id]);
    await audit(db, agentActor, 'device_uninstall_authorized', {
      targetType: 'device', targetId: device.id, details: { machine: device.machine_name, windowsUser: device.windows_user },
    });
    return { ok: true, deviceId: device.id };
  }).then((r) => { if (!r.ok) throw denied(); return r; });
}

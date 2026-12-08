'use server';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import {
  acknowledgeAlert, archiveDevice, audit, reassignDevice, requestScreenshot, setDeviceDisabled, updateDeviceDetails,
} from '@monitoring/core';
import { pool } from '@/lib/server';
import { endSession, getAdmin, requireAdmin } from '@/lib/session';

// Server actions behind the panel's buttons and dialogs. Each checks the session itself (not only the middleware),
// is audited in monitoring.audit_log by the core functions, and returns { ok, message } for the toast.

async function run(fn, okMessage) {
  const actor = await requireAdmin();
  try {
    const r = await fn(actor);
    revalidatePath('/', 'layout');
    return { ok: true, message: typeof okMessage === 'function' ? okMessage(r) : okMessage };
  } catch (err) {
    if (err?.digest?.startsWith?.('NEXT_REDIRECT')) throw err;
    return { ok: false, message: err.statusCode ? err.message : 'Something went wrong. Try again.' };
  }
}

export async function acknowledgeAlertAction(alertId) {
  return run((actor) => acknowledgeAlert(pool, String(alertId), actor), 'Alert acknowledged');
}

export async function toggleDeviceAction(deviceId, disable) {
  return run((actor) => setDeviceDisabled(pool, String(deviceId), Boolean(disable), actor), disable ? 'Device disabled' : 'Device enabled');
}

export async function archiveDeviceAction(deviceId) {
  return run((actor) => archiveDevice(pool, String(deviceId), actor), 'Device archived');
}

export async function requestScreenshotAction(deviceId) {
  return run((actor) => requestScreenshot(pool, String(deviceId), actor), 'Screenshot requested. It appears within about 30 s.');
}

/** Edit dialog: employee (assignment) + location + tags, in one save. */
export async function saveDeviceAction({ deviceId, employeeId, location, tags }) {
  return run(async (actor) => {
    const id = String(deviceId);
    const changes = [];
    if (employeeId) {
      const r = await reassignDevice(pool, id, String(employeeId), actor);
      if (r.changed) changes.push('employee');
    }
    const d = await updateDeviceDetails(pool, id, { location, tags }, actor);
    if (d.changed) changes.push('details');
    return changes;
  }, (changes) => (changes.length ? 'Changes saved' : 'No changes'));
}

export async function logoutAction() {
  const admin = await getAdmin();
  if (admin) await audit(pool, admin, 'logout').catch(() => {});
  await endSession();
  redirect('/login');
}

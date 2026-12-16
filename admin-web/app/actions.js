'use server';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import {
  acknowledgeAlert, acknowledgePersonAlert, archiveDevice, audit, restoreDevice, forgetAlertsCount, reassignDevice, requestScreenshot, saveSettings,
  setDeviceDisabled, unassignDevice, updateDeviceDetails,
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
    if (err?.code === '42P01') { // a table from a newer migration is missing in this database
      console.error('[action failed] database not migrated:', err.message);
      return { ok: false, message: 'The database needs an update first: run npm run migrate:prod (or npm run migrate for a dev database).' };
    }
    if (!err?.statusCode) console.error('[action failed]', err); // the toast says only "Something went wrong"
    return { ok: false, message: err.statusCode ? err.message : 'Something went wrong. Try again.' };
  }
}

export async function acknowledgeAlertAction(alertId) {
  return run(async (actor) => { const r = await acknowledgeAlert(pool, String(alertId), actor); forgetAlertsCount(); return r; }, 'Alert acknowledged');
}

export async function toggleDeviceAction(deviceId, disable) {
  return run((actor) => setDeviceDisabled(pool, String(deviceId), Boolean(disable), actor), disable ? 'Device disabled' : 'Device enabled');
}

export async function archiveDeviceAction(deviceId) {
  return run((actor) => archiveDevice(pool, String(deviceId), actor), 'Device archived');
}

export async function restoreDeviceAction(deviceId) {
  return run((actor) => restoreDevice(pool, String(deviceId), actor),
    (r) => (r.wasArchived ? 'Device restored. Install the agent on it again to resume monitoring.' : 'Device restored'));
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

/** People -> employee -> Alerts: acknowledge a worked-out person alert (late start, absent, ...), optional note. */
export async function acknowledgePersonAlertAction(employeeId, key, note) {
  return run(async (actor) => { const r = await acknowledgePersonAlert(pool, String(employeeId), String(key), note, actor); forgetAlertsCount(); return r; },
    (r) => (r.changed ? 'Alert acknowledged' : 'Already acknowledged'));
}

/** People -> employee -> Devices: "Assign another PC" (moves the PC from whoever has it now), optional note. */
export async function assignDeviceToEmployeeAction(deviceId, employeeId, note) {
  return run((actor) => reassignDevice(pool, String(deviceId), String(employeeId), actor, { note }),
    (r) => (r.changed ? 'PC assigned' : 'Already assigned to this person'));
}

/** People -> employee -> Devices: "Unassign" (the PC keeps reporting status only), optional note. */
export async function unassignDeviceAction(deviceId, note) {
  return run((actor) => unassignDevice(pool, String(deviceId), actor, { note }), (r) => (r.changed ? 'PC unassigned' : 'This PC is not assigned'));
}

/** Settings page: { KEY: value | null } (null = back to the default). */
export async function saveSettingsAction(changes) {
  return run((actor) => saveSettings(pool, changes, actor), (n) => (n ? `${n} setting${n === 1 ? '' : 's'} saved` : 'No changes'));
}

export async function logoutAction() {
  const admin = await getAdmin();
  if (admin) await audit(pool, admin, 'logout').catch(() => {});
  await endSession();
  redirect('/login');
}

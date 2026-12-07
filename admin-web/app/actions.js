'use server';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { acknowledgeAlert, audit, reassignDevice, setDeviceDisabled } from '@monitoring/core';
import { pool } from '@/lib/server';
import { endSession, getAdmin, requireAdmin } from '@/lib/session';

// Server actions behind the panel's forms. Every one checks the session itself (not only the middleware)
// and is audited in monitoring.audit_log by the core functions.

const done = (path, msg) => {
  revalidatePath(path);
  redirect(`${path}?${new URLSearchParams({ msg })}`);
};
const fail = (path, err) => redirect(`${path}?${new URLSearchParams({ err: err.message || 'Failed' })}`);

export async function reassignAction(formData) {
  const actor = await requireAdmin();
  let r;
  try {
    r = await reassignDevice(pool, String(formData.get('deviceId')), String(formData.get('employeeId')), actor);
  } catch (err) {
    fail('/devices', err);
  }
  done('/devices', r.changed ? 'Device re-assigned' : 'No change');
}

export async function toggleDeviceAction(formData) {
  const actor = await requireAdmin();
  const disable = formData.get('disable') === '1';
  try {
    await setDeviceDisabled(pool, String(formData.get('deviceId')), disable, actor);
  } catch (err) {
    fail('/devices', err);
  }
  done('/devices', disable ? 'Device disabled' : 'Device enabled');
}

export async function acknowledgeAction(formData) {
  const actor = await requireAdmin();
  try {
    await acknowledgeAlert(pool, String(formData.get('alertId')), actor);
  } catch (err) {
    fail('/devices', err);
  }
  done('/devices', 'Alert acknowledged');
}

export async function logoutAction() {
  const admin = await getAdmin();
  if (admin) await audit(pool, admin, 'logout').catch(() => {});
  await endSession();
  redirect('/login');
}

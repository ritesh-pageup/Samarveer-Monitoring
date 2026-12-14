import 'server-only';
import { presignScreenshotView } from '@monitoring/core';
import { s3 } from '@/lib/server';
import { fmtDate, fmtTime, initials, relTime, since } from '@/lib/format';

// Database rows -> what the redesigned UI shows (the Stitch design's "Device" shape, with real data).

const STATE = { active: 'Working', idle: 'Idle', locked: 'Locked', logged_out: 'Logged out', sleep: 'Asleep', shutdown: 'Shut down', online: 'Online' };

/** Status shown on a PC: Disabled > Offline > Unassigned > its current activity state. */
export function deviceStatus(d, live) {
  if (d.status === 'disabled') return 'Disabled';
  const online = live ? live.status !== 'offline' : d.status === 'online';
  if (!online) return 'Offline';
  if (!d.employee_id) return 'Unassigned';
  return STATE[live?.status] ?? 'Online';
}

/** "Windows 11 Pro 26H2 (build 26300, X64)" -> { full: 'Windows 11 Pro 26H2', short: 'Windows 11' } */
export function osNames(v) {
  const full = (v || '').replace(/\s*\(.*$/, '').trim();
  const m = /Windows\s+(\d+)/i.exec(full);
  return { full: full || '—', short: m ? `Windows ${m[1]}` : (full || '—') };
}

async function shotUrl(bucket, key) {
  if (!bucket || !key) return null;
  try { return await presignScreenshotView(s3, bucket, key); } catch { return null; }
}

/**
 * @param d     listDevices row
 * @param live  liveStatus row for the same device (or undefined)
 * @param ctx   { bucket, liveDeviceId, alertDeviceIds:Set, now }
 */
export async function deviceView(d, live, { bucket, liveDeviceId, alertDeviceIds, now = Date.now() }) {
  const os = osNames(d.os_version);
  const status = deviceStatus(d, live);
  const stateSince = status === 'Offline' ? d.last_seen : (live?.since ?? d.last_seen);
  return {
    id: d.id,
    pcName: d.machine_name,
    location: d.location || '',
    status,
    isLive: liveDeviceId === d.id,
    hasAlert: alertDeviceIds?.has(d.id) || false,
    employeeId: d.employee_id || null,
    employeeName: d.employee_name || null,
    employeeInitials: d.employee_name ? initials(d.employee_name) : null,
    employeeNo: d.employee_no || null,
    department: d.designation || null,
    branch: d.branch || null,
    os: os.full,
    osShort: os.short,
    windowsUser: d.windows_user || '—',
    agentVersion: d.agent_version ? `v${String(d.agent_version).replace(/\+.*$/, '')}` : '—',
    lastSeen: relTime(d.last_seen, now),
    lastSeenAt: d.last_seen ? new Date(d.last_seen).toISOString() : null,
    lastSeenMs: d.last_seen ? new Date(d.last_seen).getTime() : 0,
    sinceTime: fmtTime(stateSince),
    forDuration: since(stateSince, now),
    registered: fmtDate(d.registered_at),
    deviceGuid: d.id,
    tags: d.tags || [],
    screenshotSrc: await shotUrl(bucket, d.last_shot_key),
    screenshotTime: d.last_shot_at ? fmtTime(d.last_shot_at) : null,
    screenshotAgo: d.last_shot_at ? relTime(d.last_shot_at, now) : null,
    screenshotCount: d.screenshot_count ?? 0,
    stopReason: d.stop_reason || null,
    disabled: d.status === 'disabled',
  };
}

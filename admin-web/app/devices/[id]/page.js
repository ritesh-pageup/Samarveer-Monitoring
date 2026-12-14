import { notFound } from 'next/navigation';
import {
  activeLiveSession, dayIntervals, deviceEvents, deviceSessions, istDayBounds, listAlerts, listAssignableEmployees,
  listAudit, listDevices, listScreenshots, liveStatus, presignScreenshotView, todayIst,
} from '@monitoring/core';
import { pool, s3 } from '@/lib/server';
import { deviceView } from '@/lib/view';
import { auditView } from '@/lib/audit';
import { STATUS_LABEL, dur, fmtDate, fmtDayLabel, fmtTime, fmtTimeSec } from '@/lib/format';
import AutoRefresh from '../../auto-refresh';
import DeviceDetailView from './detail-view';

export const dynamic = 'force-dynamic';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const TABS = ['activity', 'screenshots', 'audit'];
const one = (v) => (Array.isArray(v) ? v[0] : v) || '';
const EVENTS_PER_PAGE = 25;
const END_REASON = { shutdown: 'Shutdown', service_stop: 'Service stopped', unclean: 'Unclean (crash / power loss)' };

function eventView(e, fallbackUser) {
  const p = e.payload || {};
  const user = p.windowsUser || fallbackUser;
  const map = {
    agent_start: ['Agent started', 'default', '—'],
    session_start: ['Session start', 'working', '—'],
    session_end: ['Session end', 'break', END_REASON[p.reason] ?? p.reason ?? '—'],
    lock: ['Locked', 'break', '—'],
    unlock: ['Unlocked', 'working', '—'],
    logon: ['Signed in', 'working', '—'],
    logoff: ['Signed out', 'break', '—'],
    // power_off: Windows Fast Startup "shut down" (sign-out, then hibernate); see SHUTDOWN_AFTER_LOGOFF_SECONDS.
    sleep: e.power_off ? ['Shut down', 'break', 'Windows Fast Startup'] : ['Asleep', 'break', '—'],
    resume: e.power_off ? ['Started up', 'working', '—'] : ['Resumed', 'working', '—'],
    idle: ['Idle started', 'idle', p.thresholdSeconds ? `${Math.round(p.thresholdSeconds / 60)} min no input` : '—'],
    active: ['Became active', 'working', p.idleSeconds ? `after ${dur(p.idleSeconds)} idle` : '—'],
    screenshot: ['Screenshot', 'default', p.width ? `${p.width}×${p.height}` : '—'],
  };
  const [event, tone, details] = map[e.type] ?? [e.type, 'default', '—'];
  // Row highlight: the PC going off (shutdown) and the start of work (session start, sign-in, power-on).
  const highlight = (e.type === 'sleep' && e.power_off) || (e.type === 'session_end' && p.reason === 'shutdown') ? 'off'
    : e.type === 'session_start' || e.type === 'logon' || (e.type === 'resume' && e.power_off) ? 'on' : null;
  return { id: e.event_id, time: fmtTimeSec(e.at), event, tone, details, windowsUser: user || '—', highlight };
}

async function activityData(id, day, today, eventsPage, nowMs, windowsUser) {
  const [dayStart, dayEnd] = istDayBounds(day);
  const [intervals, sessions, events] = await Promise.all([
    dayIntervals(pool, { day, deviceIds: [id] }), deviceSessions(pool, id, day),
    deviceEvents(pool, id, day, { limit: EVENTS_PER_PAGE, offset: (eventsPage - 1) * EVENTS_PER_PAGE }),
  ]);
  const span = dayEnd.getTime() - dayStart.getTime();
  const totals = { active: 0, idle: 0, break: 0, sleep: 0 };
  let first = null; let last = null;
  const segments = [];
  let cursor = dayStart.getTime();
  const push = (state, s, e, unassigned) => {
    if (e <= s) return;
    const label = state === 'none' ? 'No data' : state === 'future' ? 'Rest of the day' : STATUS_LABEL[state] ?? state;
    segments.push({
      status: state, widthPct: ((e - s) * 100) / span, unassigned,
      label: `${label} ${fmtTime(s)}–${e >= dayEnd.getTime() ? '24:00' : fmtTime(e)}${state === 'none' || state === 'future' ? '' : ` (${dur((e - s) / 1000)})`}${unassigned ? ' · unassigned' : ''}`,
    });
  };
  for (const iv of intervals) {
    const s = Math.max(new Date(iv.started_at).getTime(), cursor);
    const e = new Date(iv.ended_at).getTime();
    if (s > cursor) push('none', cursor, s);
    push(iv.state, s, e, !iv.employee_id);
    cursor = Math.max(cursor, e);
    const secs = Math.max(0, (e - s) / 1000);
    if (iv.state === 'active') totals.active += secs;
    else if (iv.state === 'idle') totals.idle += secs;
    else if (iv.state === 'sleep') totals.sleep += secs;
    else totals.break += secs;
    if (iv.state === 'active' || iv.state === 'idle') { first ??= s; last = e; }
  }
  const endOfData = day === today ? Math.min(nowMs, dayEnd.getTime()) : dayEnd.getTime();
  if (cursor < endOfData) push('none', cursor, endOfData);
  if (day === today && endOfData < dayEnd.getTime()) push('future', Math.max(cursor, endOfData), dayEnd.getTime());
  const working = totals.active + totals.idle;
  return {
    day, dayLabel: fmtDayLabel(day), isToday: day === today,
    prevDay: new Date(dayStart.getTime() - 86400000 + 19800000).toISOString().slice(0, 10),
    nextDay: day < today ? new Date(dayEnd.getTime() + 19800000).toISOString().slice(0, 10) : null,
    stats: {
      working: dur(totals.active), idle: dur(totals.idle), onBreak: dur(totals.break), asleep: dur(totals.sleep),
      firstActive: first ? fmtTime(first) : '—', lastActive: last ? fmtTime(last) : '—', sessions: sessions.length,
      productivity: working ? `${Math.round((totals.active * 1000) / working) / 10}%` : '—',
    },
    timeline: intervals.length ? segments : [],
    sessions: sessions.map((s) => ({
      window: `${fmtTime(s.started_at)} → ${s.ended_at ? fmtTime(s.ended_at) : 'running'}`,
      duration: dur(((s.ended_at ? new Date(s.ended_at).getTime() : nowMs) - new Date(s.started_at).getTime()) / 1000),
      endReason: s.ended_at ? END_REASON[s.end_reason] ?? s.end_reason ?? '—' : '—',
    })),
    events: events.rows.map((e) => eventView(e, windowsUser)),
    eventsTotal: events.total, eventsPage, eventsPerPage: EVENTS_PER_PAGE,
  };
}

async function screenshotData(id, win, n) {
  const hours = { '24h': 24, '6h': 6, '1h': 1 }[win] ?? 24;
  const limit = Math.min(Math.max(60, n), 720);
  const rows = await listScreenshots(pool, { deviceId: id, from: new Date(Date.now() - hours * 3600000), limit: limit + 1 });
  const bucket = process.env.S3_BUCKET;
  const items = await Promise.all(rows.slice(0, limit).map(async (s) => {
    const h = Number(fmtTime(s.captured_at).slice(0, 2));
    return {
      id: s.id,
      hourGroup: `${String(h).padStart(2, '0')}:00 – ${String((h + 1) % 24).padStart(2, '0')}:00`,
      time: fmtTime(s.captured_at),
      fullTime: `${fmtDate(s.captured_at)}, ${fmtTimeSec(s.captured_at)} IST`,
      resolution: s.width ? `${s.width}×${s.height}` : '—',
      employee: s.employee_name ? `${s.employee_name}${s.employee_no ? ` (${s.employee_no})` : ''}` : 'Unassigned',
      src: bucket ? await presignScreenshotView(s3, bucket, s.s3_key).catch(() => null) : null,
    };
  }));
  return { window: hours === 24 ? '24h' : win, items, hasMore: rows.length > limit, n: limit };
}

export default async function DevicePage({ params, searchParams }) {
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  const sp = await searchParams;
  const tab = TABS.includes(one(sp.tab)) ? one(sp.tab) : 'activity';
  const today = todayIst();
  const [rows, live, alerts, active, employees] = await Promise.all([
    listDevices(pool, { deviceId: id }), liveStatus(pool), listAlerts(pool, { deviceId: id, needsAttention: true }),
    activeLiveSession(pool), listAssignableEmployees(pool),
  ]);
  const d = rows[0];
  if (!d) notFound();
  const now = live[0]?.db_now ? new Date(live[0].db_now).getTime() : Date.now();
  const device = await deviceView(d, live.find((r) => r.device_id === id), {
    bucket: process.env.S3_BUCKET, liveDeviceId: active?.device_id ?? null, alertDeviceIds: new Set(alerts.map((a) => a.device_id)), now,
  });

  let data = null;
  if (tab === 'activity') {
    const day = DAY.test(one(sp.day)) && one(sp.day) <= today ? one(sp.day) : today;
    data = await activityData(id, day, today, Math.max(1, Number(one(sp.ep)) || 1), now, d.windows_user);
  } else if (tab === 'screenshots') {
    data = await screenshotData(id, one(sp.win) || '24h', Number(one(sp.n)) || 60);
  } else {
    data = { rows: (await listAudit(pool, { deviceId: id, limit: 500 })).map(auditView), now };
  }

  return (
    <>
      {(tab !== 'activity' || data.isToday) && <AutoRefresh seconds={30} />}
      <DeviceDetailView
        device={device}
        tab={tab}
        data={data}
        counts={{ screenshots: device.screenshotCount }}
        alerts={alerts.map((a) => ({ id: a.id, time: fmtTime(a.raised_at), message: a.message }))}
        employees={employees.map((e) => ({ id: e.id, name: e.name, employeeNo: e.employee_no, designation: e.designation ?? null }))}
      />
    </>
  );
}

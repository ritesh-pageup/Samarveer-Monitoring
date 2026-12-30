import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ArrowLeft, Monitor } from 'lucide-react';
import {
  HEARTBEAT_SECONDS, deviceAlerts, deviceDay, deviceEvents, deviceHistory, devicePerformance, listAssignableEmployees, listAudit, listScreenshots, liveSettings,
  presignScreenshotView, resolvePerfPeriod, screenshotSettings,
} from '@monitoring/core';
import { pool, s3 } from '@/lib/server';
import { auditView } from '@/lib/audit';
import { dur, fmtDate, fmtDayTime, fmtTime, fmtTimeSec, initials, relTime } from '@/lib/format';
import AutoRefresh from '../../auto-refresh';
import { Avatar, Card, StatusPill } from '../../_dashboard/ui';
import { ActivityPeriods, LatestShotCard, TimelineCard, WorkSummary, buildDay } from '../../_detail/day';
import { AckAllButton, DayPicker, PerfPicker } from '../../people/[id]/parts';
import PerformanceTab from '../../people/[id]/performance';
import ScreenshotsTab, { ShotWindow } from '../../people/[id]/screenshots';
import { CopyId, PersonAlertList, PersonAudit, RangePicker, UnassignButton } from '../../people/[id]/manage';
import { AssignTrigger, DeviceHeaderActions } from './parts';
import { alertRows, auditRows } from '../../_detail/alerts';

export const dynamic = 'force-dynamic';

// One PC (design: Devices · PC detail). Tabs: Overview, Performance, Screenshots, Device info (details, sessions,
// raw events), Alerts & audit. ?day= picks the day, ?tab= the tab; Performance also ?pm=, Screenshots ?win= / ?n=,
// Alerts ?ar= / ?ao=, raw events ?ep= (page).

const TZ = 'Asia/Kolkata';
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const TABS = ['overview', 'performance', 'screenshots', 'info', 'alerts'];
const SHOT_HOURS = { '24h': 24, '6h': 6, '1h': 1 };
const EVENTS_PER_PAGE = 25;
const END_REASON = { shutdown: 'Shutdown', service_stop: 'Service stopped', unclean: 'Unclean (crash / power loss)' };
const pct = (v) => (v === null || v === undefined ? '—' : `${v.toFixed(1)}%`);
const long = (sec) => (sec >= 86400 ? `${Math.floor(sec / 86400)}d ${Math.floor((sec % 86400) / 3600)}h` : dur(sec));
const ago = (d, now) => long(Math.max(0, (now - new Date(d).getTime()) / 1000));
const istDayOf = (d) => new Date(new Date(d).getTime() + 19800000).toISOString().slice(0, 10);
const addDays = (d, n) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const seenText = (d, now) => { const t = relTime(d, now); return t === 'Just now' ? 'just now' : t; };
const dayLabel = (day, today) => {
  const s = new Date(`${day}T00:00:00Z`).toLocaleDateString('en-GB', { timeZone: 'UTC', weekday: 'short', day: '2-digit', month: 'short', year: 'numeric' }).replace(',', '');
  return day === today ? `Today, ${s}` : s;
};
function perfLabel(p, today) {
  const dm = (d) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', { timeZone: 'UTC', day: 'numeric', month: 'short' });
  if (p.mode === 'day') return dayLabel(p.from, today);
  if (p.mode === 'week') return `${p.from <= today && today <= p.to ? 'This week' : 'Week'} · ${dm(p.from)} – ${dm(p.to)}`;
  if (p.mode === 'month') {
    const m = new Date(`${p.from}T00:00:00Z`).toLocaleDateString('en-GB', { timeZone: 'UTC', month: 'long', year: 'numeric' });
    return p.from <= today && today <= p.to ? `This month · ${m}` : m;
  }
  return `${dm(p.from)} – ${dm(p.to)}`;
}

/** Raw agent events: label, tone, details; shutdowns red, start of work green (as before). */
function eventView(e, fallbackUser) {
  const p = e.payload || {};
  const map = {
    agent_start: ['Agent started', '—'],
    session_start: ['Session start', '—'],
    session_end: ['Session end', END_REASON[p.reason] ?? p.reason ?? '—'],
    lock: ['Locked', '—'], unlock: ['Unlocked', '—'], logon: ['Signed in', '—'], logoff: ['Signed out', '—'],
    // power_off: Windows Fast Startup "shut down" (sign-out, then hibernate); see SHUTDOWN_AFTER_LOGOFF_SECONDS.
    sleep: e.power_off ? ['Shut down', 'Windows Fast Startup'] : ['Asleep', '—'],
    resume: e.power_off ? ['Started up', '—'] : ['Resumed', '—'],
    idle: ['Idle started', p.thresholdSeconds ? `${Math.round(p.thresholdSeconds / 60)} min no input` : '—'],
    active: ['Became active', p.idleSeconds ? `after ${dur(p.idleSeconds)} idle` : '—'],
    screenshot: ['Screenshot', p.width ? `${p.width}×${p.height}` : '—'],
  };
  const [event, details] = map[e.type] ?? [e.type, '—'];
  const highlight = (e.type === 'sleep' && e.power_off) || (e.type === 'session_end' && p.reason === 'shutdown') ? 'off'
    : e.type === 'session_start' || e.type === 'logon' || (e.type === 'resume' && e.power_off) ? 'on' : null;
  return { id: e.event_id, time: fmtTimeSec(e.at), event, details, windowsUser: p.windowsUser || fallbackUser || '—', highlight };
}

export async function generateMetadata({ params }) {
  const { id } = await params;
  const { rows: [d] } = await pool.query('SELECT machine_name FROM monitoring.devices WHERE id::text = $1', [id]).catch(() => ({ rows: [] }));
  return { title: `${d?.machine_name ?? 'PC'} · Devices · Samarveer Monitoring` };
}

export default async function DevicePage({ params, searchParams }) {
  const { id } = await params;
  const sp = await searchParams;
  const one = (k) => (Array.isArray(sp[k]) ? sp[k][0] : sp[k]) || '';
  const todayNow = new Date(Date.now() + 19800000).toISOString().slice(0, 10);
  let data;
  try {
    data = await deviceDay(pool, id, DAY.test(one('day')) && one('day') <= todayNow ? one('day') : todayNow);
  } catch (err) {
    if (err.statusCode === 404) notFound();
    throw err;
  }
  const { device: d, employee: emp, status, totals: t, today, day } = data;
  const tab = TABS.includes(one('tab')) ? one('tab') : 'overview';
  const now = new Date(data.now).getTime();
  const isToday = day === today;
  const dayStartMs = new Date(data.dayStart).getTime();
  const bucket = process.env.S3_BUCKET;
  const sign = async (s) => (bucket && s ? presignScreenshotView(s3, bucket, s.s3_key).catch(() => null) : null);
  const shotEvery = Math.round(screenshotSettings().screenshotIntervalSeconds / 60);
  const live = liveSettings().liveEnabled;
  const assigned = Boolean(d.employeeId);
  const canLive = assigned && d.online && !d.disabled && live;
  const canRequest = assigned && d.online && !d.disabled;
  const why = !assigned ? 'Assign an employee first' : d.disabled ? 'Monitoring is disabled' : !d.online ? 'The PC is offline' : 'Live view is turned off';

  // ---- data for the tab on screen
  const win = SHOT_HOURS[one('win')] ? one('win') : '24h';
  const shotLimit = Math.min(720, Math.max(60, Number.parseInt(one('n'), 10) || 60));
  const eventsPage = Math.max(1, Number.parseInt(one('ep'), 10) || 1);
  const rangeDays = [7, 30, 90].includes(Number(one('ar'))) ? Number(one('ar')) : 30;
  const rangeOffset = Math.max(0, Math.min(36, Number.parseInt(one('ao'), 10) || 0));
  const rangeTo = addDays(today, -rangeOffset * rangeDays);
  const rangeFrom = addDays(rangeTo, -(rangeDays - 1));
  const rangeStart = new Date(Date.parse(`${rangeFrom}T00:00:00+05:30`));
  const rangeEnd = new Date(Date.parse(`${addDays(rangeTo, 1)}T00:00:00+05:30`));
  const rangeLabel = rangeOffset === 0 ? `Last ${rangeDays} days`
    : `${new Date(`${rangeFrom}T00:00:00Z`).toLocaleDateString('en-GB', { timeZone: 'UTC', day: 'numeric', month: 'short' })} – ${new Date(`${rangeTo}T00:00:00Z`).toLocaleDateString('en-GB', { timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric' })}`;
  let perfPeriod = null;
  if (tab === 'performance') {
    const mode = ['day', 'week', 'month', 'custom'].includes(one('pm')) ? one('pm') : 'day';
    try { perfPeriod = resolvePerfPeriod({ mode, day, from: one('from'), to: one('to') }, today); } catch {
      const w = resolvePerfPeriod({ mode: 'week', day }, today);
      perfPeriod = resolvePerfPeriod({ mode: 'custom', from: w.from, to: w.to > today ? today : w.to }, today);
    }
  }
  // Independent queries start together and are awaited once (each database round trip is ~150 ms from the VPS).
  const tabDataP = Promise.all([
    tab === 'overview' ? listScreenshots(pool, { deviceId: d.id, limit: 1 }) : [],
    tab === 'screenshots' ? listScreenshots(pool, { deviceId: d.id, from: new Date(now - SHOT_HOURS[win] * 3600000), limit: shotLimit + 1 }) : [],
    tab === 'overview' || tab === 'info' ? deviceEvents(pool, d.id, day, { limit: tab === 'info' ? EVENTS_PER_PAGE : 1, offset: tab === 'info' ? (eventsPage - 1) * EVENTS_PER_PAGE : 0 }) : null,
    tab === 'alerts' ? listAudit(pool, { deviceId: d.id, limit: 1000 }) : [],
    perfPeriod ? devicePerformance(pool, d.id, perfPeriod) : null,
    listAssignableEmployees(pool),
    tab === 'screenshots' ? pool.query(`SELECT COUNT(*)::int AS n FROM monitoring.screenshots WHERE device_id = $1 AND captured_at >= NOW() - make_interval(hours => $2)`, [d.id, SHOT_HOURS[win]]).then((r) => r.rows[0].n) : 0,
  ]);
  // Alerts: the same rules as People -> Alerts, for whoever had this PC (badge: open in the last 30 days)
  const alertsP = Promise.all([
    deviceAlerts(pool, d.id, { from: addDays(today, -29), to: today }),
    tab === 'alerts' && !(rangeDays === 30 && rangeOffset === 0) ? deviceAlerts(pool, d.id, { from: rangeFrom, to: rangeTo }) : null,
  ]);
  const infoP = tab === 'info'
    ? Promise.all([deviceHistory(pool, d.id), listAudit(pool, { deviceId: d.id, limit: 4 })])
    : Promise.resolve([null, []]);
  const [[latest, shots, events, audit, perf, employees, inWin], [badgeAlerts, rangeAlerts], [info, infoAudit]] =
    await Promise.all([tabDataP, alertsP, infoP]);
  const alertsData = rangeAlerts ?? badgeAlerts;
  const latestSrc = await sign(latest[0]);
  const shotItems = await Promise.all(shots.slice(0, shotLimit).map(async (s) => {
    const h = Number(fmtTime(s.captured_at).slice(0, 2));
    return {
      id: s.id, time: fmtTime(s.captured_at), pc: s.employee_name ?? 'Unassigned', src: await sign(s),
      hourGroup: `${String(h).padStart(2, '0')}:00 – ${String((h + 1) % 24).padStart(2, '0')}:00${istDayOf(s.captured_at) === today ? '' : ` · ${fmtDate(s.captured_at)}`}`,
      fullTime: `${fmtDate(s.captured_at)}, ${fmtTime(s.captured_at)} IST`, resolution: s.width ? `${s.width}×${s.height}` : '—',
    };
  }));

  // ---- attention banner
  const attention = data.attention.map((a) => ({
    disabled: 'Monitoring is disabled: the agent can’t report until you enable it (… menu)',
    unassigned: 'Activity is recorded, but not counted for any employee until you assign it',
    not_reporting: `Not reporting for ${ago(a.since, now)}`,
    stopped: 'The agent was stopped on this PC',
    idle: `Idle for ${ago(a.since, now)}, over the ${a.limitMinutes}m limit`,
    low_productivity: `Productivity ${pct(a.productivity)}, below ${a.limit}% today`,
    update: `Agent v${a.version} is out of date (latest v${a.latest})`,
  }[a.kind]));
  const unassignedOnly = data.attention.length > 0 && data.attention[0].kind === 'unassigned';
  const bannerTitle = unassignedOnly ? 'No one is assigned to this PC'
    : attention.length === 1 ? '1 thing needs attention' : `${attention.length} things need attention`;

  const view = buildDay({ periods: data.periods, totals: t, status, isToday, now, dayStartMs });
  const lastActiveIsNow = isToday && (status.group === 'working' || status.group === 'idle');
  const qs = (patch) => {
    const next = new URLSearchParams({ ...(day !== today ? { day } : {}), ...patch });
    for (const [k, v] of [...next]) if (!v || (k === 'tab' && v === 'overview')) next.delete(k);
    return next.size ? `?${next}` : '';
  };
  const tabBtn = (k, label, count) => (
    <Link key={k} href={`/devices/${d.id}${qs({ tab: k })}`} aria-current={tab === k ? 'page' : undefined}
      className={`inline-flex items-center gap-sm pb-md border-b-2 font-label text-label-lg whitespace-nowrap ${tab === k ? 'border-light-text text-light-text' : 'border-transparent text-light-text-muted hover:text-light-text'}`}>
      {label}{count ? <span className="px-sm rounded-full bg-light-surface-muted border border-light-border font-label text-[11px] leading-[16px] text-light-text-muted tabular-nums">{count}</span> : null}
    </Link>
  );
  const statusNote = status.group === 'offline' || status.group === 'disabled'
    ? (d.lastSeen ? `last seen ${istDayOf(d.lastSeen) === today ? fmtTime(d.lastSeen) : fmtDayTime(d.lastSeen)}` : 'never seen')
    : status.since ? `for ${ago(status.since, now)}` : '';
  const deviceForActions = { id: d.id, pcName: d.pcName, employeeId: d.employeeId, location: d.location ?? '', tags: d.tags, disabled: d.disabled };
  const agentText = d.agentVersion ? `v${String(d.agentVersion).replace(/\+.*$/, '')}` : '—';

  return (
    <main className="flex-1 w-full max-w-[1600px] mx-auto px-base md:px-2xl py-xl flex flex-col gap-lg">
      {isToday && <AutoRefresh seconds={30} />}
      <div>
        <Link href="/devices" className="inline-flex items-center gap-sm px-md py-sm rounded-md border border-light-border bg-light-surface font-label text-label-md text-light-text hover:bg-light-surface-muted">
          <ArrowLeft className="w-base h-base" aria-hidden="true" />Back to Devices
        </Link>
      </div>

      {/* Header */}
      <Card className="p-lg flex flex-col gap-lg">
        <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-base">
          <div className="flex items-center gap-base min-w-0">
            <span className="inline-flex items-center justify-center w-[64px] h-[64px] rounded-lg bg-light-surface-muted border border-light-border shrink-0">
              <Monitor className="w-xl h-xl text-light-text-muted" aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <h1 className="font-display text-[26px] leading-[32px] font-bold text-light-text truncate">{d.pcName}</h1>
              <p className="font-body text-body-md text-light-text-muted">
                {emp ? `Assigned to ${emp.name}` : 'Unassigned PC'} · {d.os.name}{d.location ? ` · ${d.location}` : ''}
              </p>
            </div>
          </div>
          <DeviceHeaderActions device={deviceForActions} canLive={canLive} liveTitle={why} canRequest={canRequest} requestTitle={why}
            employees={employees.map((x) => ({ id: x.id, name: x.name, employeeNo: x.employee_no, designation: x.designation ?? null }))} />
        </div>
        <dl className="grid grid-cols-2 lg:grid-cols-4 gap-base pt-lg border-t border-light-border lg:divide-x divide-light-border">
          <div>
            <dt className="font-body text-body-sm text-light-text-muted">Status now</dt>
            <dd className="mt-xs flex items-center gap-sm"><StatusPill group={status.group} /><span className="font-body text-body-md text-light-text-muted">{statusNote}</span></dd>
          </div>
          <div className="lg:pl-base">
            <dt className="font-body text-body-sm text-light-text-muted">Device ID</dt>
            <dd className="mt-xs font-label text-label-lg text-light-text"><CopyId value={d.id} /></dd>
          </div>
          <div className="lg:pl-base">
            <dt className="font-body text-body-sm text-light-text-muted">Assigned to</dt>
            <dd className="mt-xs flex items-center gap-sm font-label text-label-lg">
              {emp ? <Link href={`/people/${emp.id}`} className="text-light-text hover:text-light-primary">{emp.name}</Link>
                : <><span className="text-status-idle-text">Not assigned</span>{!d.disabled && <AssignTrigger className="text-light-primary hover:underline">Assign →</AssignTrigger>}</>}
            </dd>
          </div>
          <div className="lg:pl-base">
            <dt className="font-body text-body-sm text-light-text-muted">Branch</dt>
            <dd className="mt-xs font-label text-label-lg text-light-text">{emp?.branch ?? '—'}</dd>
          </div>
        </dl>
      </Card>

      {/* Needs attention */}
      {attention.length > 0 && (
        <div role="status" className="rounded-lg bg-[#1F2329] text-white px-lg py-md flex flex-col sm:flex-row sm:items-center gap-md">
          <span className="inline-flex items-center justify-center w-[32px] h-[32px] rounded-md bg-[#FEF3C7] text-status-idle-text font-bold shrink-0" aria-hidden="true">!</span>
          <div className="flex-1 min-w-0">
            <p className="font-label text-label-lg">{bannerTitle}</p>
            <p className="font-body text-body-sm text-white/70">{attention.join(' · ')}</p>
          </div>
          {!assigned && !d.disabled
            ? <AssignTrigger className="px-base py-sm rounded-md bg-light-surface text-status-idle-text font-label text-label-md hover:opacity-90 shrink-0">Assign employee</AssignTrigger>
            : data.openAlertIds.length > 0 && <AckAllButton ids={data.openAlertIds} />}
        </div>
      )}

      {/* Tabs + period */}
      <div className="flex flex-col 2xl:flex-row 2xl:items-end 2xl:justify-between gap-base border-b border-light-border">
        <nav aria-label="PC sections" className="flex gap-xl -mb-px overflow-x-auto overflow-y-hidden pt-[2px] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {tabBtn('overview', 'Overview')}
          {tabBtn('performance', 'Performance')}
          {tabBtn('screenshots', 'Screenshots', data.screenshots.count)}
          {tabBtn('info', 'Device info')}
          {tabBtn('alerts', 'Alerts & audit', badgeAlerts.open)}
        </nav>
        <div className="pb-md h-[54px] shrink-0 flex items-end 2xl:justify-end">
          {tab === 'performance' && perfPeriod
            ? <PerfPicker mode={perfPeriod.mode} anchor={perfPeriod.anchor} from={perfPeriod.from} to={perfPeriod.to} today={today} label={perfLabel(perfPeriod, today)} canNext={perfPeriod.to < today} />
            : tab === 'screenshots' ? <ShotWindow value={win} />
              : tab === 'alerts' ? <RangePicker days={rangeDays} offset={rangeOffset} label={rangeLabel} />
                : <DayPicker day={day} today={today} label={dayLabel(day, today)} />}
        </div>
      </div>

      {tab === 'overview' && (
        <>
          <WorkSummary totals={t} target={data.productivityTarget} isToday={isToday} day={day} lastActiveIsNow={lastActiveIsNow}
            sessionsText={data.sessions.length ? `${data.sessions.length} on this PC` : '—'} />
          <TimelineCard view={view} isToday={isToday} now={now} />
          <div className="grid grid-cols-1 xl:grid-cols-[1.6fr_1fr] gap-lg items-start">
            <ActivityPeriods view={view} day={day} dayStartMs={dayStartMs} idleLimitMinutes={data.idleLimitMinutes}
              footer={{ firstSession: data.sessions[0], eventsHref: `/devices/${d.id}${qs({ tab: 'info' })}`, eventsTotal: events?.total ?? 0 }} />
            <div className="flex flex-col gap-lg">
              <LatestShotCard shot={latest[0] ?? null} src={latestSrc} count={data.screenshots.count} allHref={`/devices/${d.id}?tab=screenshots`}
                requestDeviceId={assigned ? d.id : null} canRequest={canRequest} everyMin={shotEvery} now={now} />
              <Card className="p-lg flex flex-col gap-md">
                <div className="flex items-center justify-between gap-sm">
                  <h2 className="font-title text-[17px] font-semibold text-light-text">This PC</h2>
                  <Link href={`/devices/${d.id}?tab=info`} className="font-label text-label-md text-light-primary hover:underline">Device info →</Link>
                </div>
                <div className="flex items-center gap-md">
                  <span className="inline-flex items-center justify-center w-[40px] h-[40px] rounded-md bg-light-surface-muted border border-light-border shrink-0"><Monitor className="w-base h-base text-light-text-muted" aria-hidden="true" /></span>
                  <div className="min-w-0">
                    <p className="font-label text-label-lg text-light-text">{d.pcName}</p>
                    <p className="flex items-center gap-xs font-body text-body-sm text-light-text-muted">
                      <span className={`w-[7px] h-[7px] rounded-full ${d.online ? 'bg-fill-working' : 'bg-fill-offline'}`} aria-hidden="true" />
                      {data.attention.some((a) => a.kind === 'not_reporting') ? 'Offline · not reporting' : d.online ? 'Online · reporting normally' : 'Offline'}
                    </p>
                  </div>
                </div>
                <dl className="grid grid-cols-2 gap-md">
                  {[['OS', d.os.name], ['Last seen', relTime(d.lastSeen, now)], ['Windows user', (d.windowsUser ?? '—').replace(/^.*\\/, '')], ['Agent', agentText]].map(([l, v]) => (
                    <div key={l}><dt className="font-body text-body-sm text-light-text-muted">{l}</dt><dd className={`font-body text-body-md ${l === 'Agent' && d.outdated ? 'text-status-idle-text' : 'text-light-text'}`}>{v}</dd></div>
                  ))}
                </dl>
              </Card>
            </div>
          </div>
        </>
      )}

      {tab === 'performance' && perf && <PerformanceTab perf={perf} isToday={isToday} />}

      {tab === 'screenshots' && (
        <ScreenshotsTab name={d.pcName} pc={assigned ? { id: d.id, online: canRequest } : null}
          data={{ items: shotItems, hasMore: shots.length > shotLimit, n: shotLimit, total: inWin, window: win, everyMin: shotEvery, pcs: [] }} />
      )}

      {tab === 'info' && info && (
        <>
          <div className="grid grid-cols-1 xl:grid-cols-[1.75fr_1fr] gap-lg items-start">
            <div className="flex flex-col gap-lg min-w-0">
              {/* Assigned to */}
              <Card className="p-lg flex flex-col gap-base">
                <h2 className="font-title text-[17px] font-semibold text-light-text">Assigned to</h2>
                {emp ? (
                  <div className="rounded-md border border-light-border p-base flex flex-wrap items-center justify-between gap-md">
                    <Link href={`/people/${emp.id}`} className="flex items-center gap-md min-w-0 group">
                      <Avatar name={emp.name} initials={initials(emp.name)} />
                      <span className="min-w-0 flex flex-col">
                        <span className="font-label text-label-lg text-light-text group-hover:text-light-primary">{emp.name}</span>
                        <span className="font-body text-body-sm text-light-text-muted">
                          {[emp.employeeNo, emp.department ?? 'No department', info.items[0] && !info.items[0].to ? `since ${fmtDate(info.items[0].from)}` : null].filter(Boolean).join(' · ')}
                        </span>
                      </span>
                    </Link>
                    {!d.disabled && (
                      <div className="flex gap-sm">
                        <AssignTrigger className="px-base py-sm rounded-md border border-light-border bg-light-surface font-label text-label-md text-light-text hover:bg-light-surface-muted">Change</AssignTrigger>
                        <UnassignButton deviceId={d.id} pcName={d.pcName} name={emp.name} />
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="rounded-md border border-[#FCD9A5] bg-[#FFF8E6] p-base flex flex-wrap items-center justify-between gap-md">
                    <div className="flex items-center gap-md">
                      <span className="inline-flex items-center justify-center w-[36px] h-[36px] rounded-full bg-[#FEF3C7] text-status-idle-text font-bold shrink-0" aria-hidden="true">?</span>
                      <span className="flex flex-col">
                        <span className="font-label text-label-lg text-light-text">Not assigned</span>
                        <span className="font-body text-body-sm text-light-text-muted">
                          {info.lastUsed ? `Last used by ${info.lastUsed.name} until ${fmtDate(info.lastUsed.until)}` : 'Never assigned to anyone yet'}
                        </span>
                      </span>
                    </div>
                    {!d.disabled && <AssignTrigger className="px-base py-sm rounded-md bg-light-primary text-light-on-primary font-label text-label-md hover:opacity-90">Assign employee</AssignTrigger>}
                  </div>
                )}
              </Card>

              {/* Details */}
              <Card className="p-lg flex flex-col gap-base">
                <div className="flex items-center justify-between gap-sm">
                  <h2 className="font-title text-[17px] font-semibold text-light-text">Details</h2>
                  {!d.disabled && <AssignTrigger className="font-label text-label-md text-light-primary hover:underline">Edit</AssignTrigger>}
                </div>
                <dl className="grid grid-cols-2 md:grid-cols-3 gap-x-lg gap-y-md">
                  <div><dt className="font-body text-body-sm text-light-text-muted">Operating system</dt><dd className="font-body text-body-md text-light-text" title={d.osVersion ?? ''}>{d.os.name}</dd></div>
                  <div className="min-w-0"><dt className="font-body text-body-sm text-light-text-muted">Windows user</dt><dd className="font-body text-body-md text-light-text truncate" title={d.windowsUser ?? ''}>{(d.windowsUser ?? '—').replace(/^.*\\/, '')}</dd></div>
                  <div><dt className="font-body text-body-sm text-light-text-muted">Device ID</dt><dd className="font-body text-body-md text-light-text"><CopyId value={d.id} /></dd></div>
                  <div><dt className="font-body text-body-sm text-light-text-muted">Registered</dt><dd className="font-body text-body-md text-light-text">{d.registeredAt ? fmtDate(d.registeredAt) : '—'}</dd></div>
                  <div>
                    <dt className="font-body text-body-sm text-light-text-muted">Department</dt>
                    <dd className={`font-body text-body-md ${emp?.department ? 'text-light-text' : 'text-status-idle-text'}`}>{emp ? emp.department ?? 'Not set in HRMS' : 'Not set'}</dd>
                    <dd className="font-body text-[11px] text-light-text-muted">{emp ? 'from the employee in HRMS' : 'comes from the assigned employee'}</dd>
                  </div>
                  <div><dt className="font-body text-body-sm text-light-text-muted">Branch</dt><dd className="font-body text-body-md text-light-text">{emp?.branch ?? '—'}</dd></div>
                  <div><dt className="font-body text-body-sm text-light-text-muted">Location</dt><dd className="font-body text-body-md text-light-text">{d.location || '—'}</dd></div>
                </dl>
                <div>
                  <p className="font-body text-body-sm text-light-text-muted">Tags</p>
                  <div className="mt-xs flex flex-wrap items-center gap-xs">
                    {d.tags.map((tg) => <span key={tg} className="px-sm py-[2px] rounded-md bg-light-surface-muted border border-light-border font-body text-body-sm text-light-text">{tg}</span>)}
                    {!d.disabled && <AssignTrigger className="font-label text-label-sm text-light-primary hover:underline">+ Add</AssignTrigger>}
                    {d.disabled && d.tags.length === 0 && <span className="font-body text-body-sm text-light-text-muted">—</span>}
                  </div>
                </div>
              </Card>

              {/* Assignment history */}
              <Card className="p-lg flex flex-col">
                <h2 className="font-title text-[17px] font-semibold text-light-text">Assignment history</h2>
                <ul className="mt-sm divide-y divide-light-border">
                  {info.current && (
                    <li className="py-md flex items-start justify-between gap-md">
                      <span className="flex items-start gap-md">
                        <span className="mt-[7px] w-[8px] h-[8px] rounded-full bg-fill-idle shrink-0" aria-hidden="true" />
                        <span>
                          <span className="flex items-center gap-sm font-label text-label-lg text-light-text">Not assigned<span className="px-sm rounded bg-[#FEF3C7] text-status-idle-text font-label text-[11px] leading-[18px]">Current</span></span>
                          <span className="block font-body text-body-sm text-light-text-muted">
                            {info.items.length === 0 ? 'Waiting for an admin to assign it' : [info.current.by ? `Unassigned by ${info.current.by}` : 'Assignment ended', info.current.note].filter(Boolean).join(' · ')}
                          </span>
                        </span>
                      </span>
                      <span className="font-body text-body-md text-light-text-muted whitespace-nowrap">{fmtDate(info.current.from)} – now</span>
                    </li>
                  )}
                  {info.items.map((h, i) => (
                    <li key={i} className="py-md flex items-start justify-between gap-md">
                      <span className="flex items-start gap-md min-w-0">
                        <span className={`mt-[7px] w-[8px] h-[8px] rounded-full shrink-0 ${h.to ? 'bg-light-text-muted/40' : 'bg-fill-working'}`} aria-hidden="true" />
                        <span className="min-w-0">
                          <span className="flex items-center gap-sm font-label text-label-lg">
                            <Link href={`/people/${h.employeeId}`} className="text-light-text hover:text-light-primary">{h.name}</Link>
                            {!h.to && <span className="px-sm rounded bg-status-working-bg text-status-working-text font-label text-[11px] leading-[18px]">Current</span>}
                          </span>
                          <span className="block font-body text-body-sm text-light-text-muted">
                            {[h.by ? `Assigned by ${h.by}` : null, h.note,
                              h.ended?.kind === 'moved' ? `Moved to ${h.ended.pcName}` : null,
                              h.ended?.kind === 'given' ? `PC given to ${h.ended.to ?? 'someone else'}${h.ended.by ? ` by ${h.ended.by}` : ''}` : null,
                              h.ended?.kind === 'unassigned' ? `Unassigned${h.ended.by ? ` by ${h.ended.by}` : ''}${h.ended.note ? ` · ${h.ended.note}` : ''}` : null].filter(Boolean).join(' · ')}
                          </span>
                        </span>
                      </span>
                      <span className="font-body text-body-md text-light-text-muted whitespace-nowrap">{fmtDate(h.from)} – {h.to ? fmtDate(h.to) : 'now'}</span>
                    </li>
                  ))}
                  <li className="py-md flex items-start justify-between gap-md">
                    <span className="flex items-start gap-md">
                      <span className="mt-[7px] w-[8px] h-[8px] rounded-full bg-light-text-muted/40 shrink-0" aria-hidden="true" />
                      <span><span className="block font-label text-label-lg text-light-text">Registered</span><span className="block font-body text-body-sm text-light-text-muted">Agent installed</span></span>
                    </span>
                    <span className="font-body text-body-md text-light-text-muted whitespace-nowrap">{fmtDate(info.registeredAt)}</span>
                  </li>
                </ul>
              </Card>
            </div>

            <div className="flex flex-col gap-lg">
              {/* Health */}
              <Card className="p-lg flex flex-col">
                <h2 className="font-title text-[17px] font-semibold text-light-text">Health</h2>
                <dl className="mt-sm divide-y divide-light-border font-body text-body-md">
                  {[
                    ['Agent', <span key="a" className="inline-flex items-center gap-xs"><span className={`w-[7px] h-[7px] rounded-full ${d.outdated ? 'bg-fill-idle' : 'bg-fill-working'}`} aria-hidden="true" />{agentText} · {d.outdated ? <span className="text-status-idle-text">update to v{d.latestAgent}</span> : 'Up to date'}</span>],
                    ['Reporting', <span key="r" className="inline-flex items-center gap-xs">
                      <span className={`w-[7px] h-[7px] rounded-full ${d.disabled ? 'bg-light-text-muted' : d.online ? 'bg-fill-working' : 'bg-fill-offline'}`} aria-hidden="true" />
                      {d.disabled ? 'Disabled' : d.online ? `Every ${HEARTBEAT_SECONDS} s · last ${fmtTime(d.lastSeen)}` : <span className="text-light-danger">Not reporting · last {d.lastSeen ? (istDayOf(d.lastSeen) === today ? fmtTime(d.lastSeen) : fmtDayTime(d.lastSeen)) : 'never'}</span>}
                    </span>],
                    ['Last screenshot', info.health.lastShot ? (istDayOf(info.health.lastShot) === today ? fmtTime(info.health.lastShot) : fmtDayTime(info.health.lastShot)) : '—'],
                    ['Screenshots today', String(info.health.shotsToday)],
                    ['On since', d.online && info.health.onSince ? `${istDayOf(info.health.onSince) === today ? `${fmtTime(info.health.onSince)} today` : fmtDayTime(info.health.onSince)}` : '—'],
                  ].map(([l, v]) => (
                    <div key={l} className="py-md flex items-center justify-between gap-sm">
                      <dt className="text-light-text-muted">{l}</dt><dd className="font-label text-light-text text-right">{v}</dd>
                    </div>
                  ))}
                </dl>
              </Card>

              {/* Device audit (latest) */}
              <Card className="p-lg flex flex-col">
                <div className="flex items-center justify-between gap-sm">
                  <h2 className="font-title text-[17px] font-semibold text-light-text">Device audit</h2>
                  <Link href={`/devices/${d.id}?tab=alerts`} className="font-label text-label-md text-light-primary hover:underline">View all</Link>
                </div>
                <ul className="mt-sm divide-y divide-light-border">
                  {infoAudit.map(auditView).map((r) => (
                    <li key={r.id} className="py-md">
                      <p className="font-label text-label-lg text-light-text">{r.action}{r.details && r.details !== '—' ? <span className="font-body text-body-sm text-light-text-muted"> · {r.details}</span> : null}</p>
                      <p className="font-body text-body-sm text-light-text-muted">{fmtDate(new Date(r.whenMs))} · {r.who}</p>
                    </li>
                  ))}
                  {infoAudit.length < 4 && (
                    <li className="py-md">
                      <p className="font-label text-label-lg text-light-text">Registered</p>
                      <p className="font-body text-body-sm text-light-text-muted">{fmtDate(info.registeredAt)} · System</p>
                    </li>
                  )}
                </ul>
              </Card>
            </div>
          </div>

          <Card className="flex flex-col overflow-hidden">
            <div className="px-lg pt-lg pb-md">
              <h2 className="font-title text-[17px] font-semibold text-light-text">Sessions · {dayLabel(day, today)}</h2>
              <p className="font-body text-body-sm text-light-text-muted">A session runs from the agent starting (PC on) to it stopping (shutdown, restart)</p>
            </div>
            <table className="w-full border-collapse">
              <thead className="bg-light-surface-muted/70 border-y border-light-border"><tr>
                {['Time', 'Length', 'Ended by'].map((h) => <th key={h} scope="col" className="px-lg py-sm text-left font-body text-body-sm text-light-text-muted font-normal">{h}</th>)}
              </tr></thead>
              <tbody className="divide-y divide-light-border">
                {data.sessions.length === 0 && <tr><td colSpan={3} className="px-lg py-lg text-center font-body text-body-md text-light-text-muted">No session on this day.</td></tr>}
                {[...data.sessions].reverse().map((s) => (
                  <tr key={s.id}>
                    <td className="px-lg py-md font-label text-label-md text-light-text tabular-nums">{istDayOf(s.started_at) === day ? fmtTime(s.started_at) : fmtDayTime(s.started_at)} → {s.ended_at ? (istDayOf(s.ended_at) === day ? fmtTime(s.ended_at) : fmtDayTime(s.ended_at)) : 'running'}</td>
                    <td className="px-lg py-md font-body text-body-md text-light-text tabular-nums">{long(((s.ended_at ? new Date(s.ended_at).getTime() : now) - new Date(s.started_at).getTime()) / 1000)}</td>
                    <td className="px-lg py-md font-body text-body-md text-light-text-muted">{s.ended_at ? END_REASON[s.end_reason] ?? s.end_reason ?? '—' : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>

          <Card className="flex flex-col overflow-hidden">
            <div className="px-lg pt-lg pb-md flex flex-wrap items-center justify-between gap-sm">
              <div>
                <h2 className="font-title text-[17px] font-semibold text-light-text">Raw events · {dayLabel(day, today)}</h2>
                <p className="font-body text-body-sm text-light-text-muted">What the agent reported, newest first · shutdowns in red, start of work in green</p>
              </div>
              <span className="font-body text-body-sm text-light-text-muted tabular-nums">
                {events?.total ? `${(eventsPage - 1) * EVENTS_PER_PAGE + 1}–${Math.min(eventsPage * EVENTS_PER_PAGE, events.total)} of ${events.total}` : '0 events'}
              </span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full border-collapse min-w-[600px]">
                <thead className="bg-light-surface-muted/70 border-y border-light-border"><tr>
                  {['Time', 'Event', 'Details', 'Windows user'].map((h) => <th key={h} scope="col" className="px-lg py-sm text-left font-body text-body-sm text-light-text-muted font-normal">{h}</th>)}
                </tr></thead>
                <tbody className="divide-y divide-light-border">
                  {(events?.rows ?? []).length === 0 && <tr><td colSpan={4} className="px-lg py-lg text-center font-body text-body-md text-light-text-muted">No events on this day.</td></tr>}
                  {(events?.rows ?? []).map((ev) => eventView(ev, d.windowsUser)).map((ev) => (
                    <tr key={ev.id} className={ev.highlight === 'off' ? 'bg-status-offline-bg shadow-[inset_3px_0_0_var(--color-status-offline-text)]' : ev.highlight === 'on' ? 'bg-status-working-bg shadow-[inset_3px_0_0_var(--color-status-working-text)]' : ''}>
                      <td className="px-lg py-sm font-body text-body-md text-light-text tabular-nums">{ev.time}</td>
                      <td className={`px-lg py-sm font-label text-label-md ${ev.highlight === 'off' ? 'text-status-offline-text font-semibold' : ev.highlight === 'on' ? 'text-status-working-text font-semibold' : 'text-light-text'}`}>{ev.event}</td>
                      <td className="px-lg py-sm font-body text-body-md text-light-text-muted">{ev.details}</td>
                      <td className="px-lg py-sm font-body text-body-md text-light-text-muted">{ev.windowsUser}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {events && events.total > EVENTS_PER_PAGE && (
              <nav aria-label="Event pages" className="flex items-center justify-end gap-xs px-lg py-md border-t border-light-border">
                {Array.from({ length: Math.ceil(events.total / EVENTS_PER_PAGE) }, (_, i) => i + 1)
                  .filter((n) => n === 1 || n === Math.ceil(events.total / EVENTS_PER_PAGE) || Math.abs(n - eventsPage) <= 2)
                  .map((n) => (
                    <Link key={n} href={`/devices/${d.id}${qs({ tab: 'info', ep: n > 1 ? String(n) : '' })}`} scroll={false} aria-current={n === eventsPage ? 'page' : undefined}
                      className={`inline-flex items-center justify-center min-w-2xl h-2xl px-sm rounded-md font-label text-label-md tabular-nums ${n === eventsPage ? 'bg-light-text text-light-surface' : 'border border-light-border text-light-text hover:bg-light-surface-muted'}`}>{n}</Link>
                  ))}
              </nav>
            )}
          </Card>
        </>
      )}

      {tab === 'alerts' && (
        <>
          <PersonAlertList employeeId={null} rows={alertRows(alertsData.alerts, today, { showPerson: true })}
            subtitle="Raised by the rules for whoever had this PC, and by the PC itself · newest first" />
          <PersonAudit rows={auditRows(audit.filter((r) => new Date(r.at) >= rangeStart && new Date(r.at) < rangeEnd), today).map((r) => ({ ...r, deviceId: null }))}
            rangeLabel={rangeOffset === 0 ? `the ${rangeLabel.toLowerCase()}` : rangeLabel} subtitle="Every admin action on this PC · newest first" />
        </>
      )}

      {emp && tab === 'overview' && (
        <p className="font-body text-body-sm text-light-text-muted">
          <Avatar name={emp.name} initials={initials(emp.name)} size="sm" /> Time on this PC counts for <Link href={`/people/${emp.id}`} className="text-light-primary hover:underline">{emp.name}</Link> from their assignment on.
          Time while no one was assigned is shown as “Unassigned PC”.
        </p>
      )}
    </main>
  );
}

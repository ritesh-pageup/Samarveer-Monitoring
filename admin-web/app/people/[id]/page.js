import Link from 'next/link';
import { notFound } from 'next/navigation';
import { AlertTriangle, ArrowLeft, Monitor, PlaySquare } from 'lucide-react';
import { assignmentHistory, deviceEvents, employeeDay, employeePerformance, listDevices, listScreenshots, personAlerts, personAudit, liveSettings, presignScreenshotView, resolvePerfPeriod, screenshotSettings } from '@monitoring/core';
import { pool, s3 } from '@/lib/server';
import { auditView } from '@/lib/audit';
import { dur, fmtDate, fmtDayTime, fmtTime, initials, relTime } from '@/lib/format';

const SHOT_HOURS = { '24h': 24, '6h': 6, '1h': 1 };
import { osNames } from '@/lib/view';
import AlertAckButton from '@/components/AlertAckButton';
import SafeImg from '@/components/SafeImg';
import AutoRefresh from '../../auto-refresh';
import { Avatar, Card, StatusPill } from '../../_dashboard/ui';
import { AckAllButton, DayPicker, DayTimeline, MoreMenu, PerfPicker, RequestScreenshotButton } from './parts';
import PerformanceTab from './performance';
import { alertRows, auditRows } from '../../_detail/alerts';
import { ActivityPeriods, LatestShotCard, TimelineCard, WorkSummary, buildDay } from '../../_detail/day';
import ScreenshotsTab, { ShotWindow } from './screenshots';
import { AssignPcButton, CopyId, PersonAlertList, PersonAudit, RangePicker, UnassignButton } from './manage';

export const dynamic = 'force-dynamic';

// One employee (design: People detail). Tabs: Overview, Performance, Screenshots, Devices, Alerts & audit (no
// Attendance tab). ?day=YYYY-MM-DD picks the day (default today), ?tab= the tab; Performance also takes
// ?pm=day|week|month|custom (+ from, to for custom).

const TZ = 'Asia/Kolkata';
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const TABS = ['overview', 'performance', 'screenshots', 'devices', 'alerts'];
const pct = (v) => (v === null || v === undefined ? '—' : `${v.toFixed(1)}%`);
const long = (sec) => (sec >= 86400 ? `${Math.floor(sec / 86400)}d ${Math.floor((sec % 86400) / 3600)}h` : dur(sec));
const ago = (d, now) => long(Math.max(0, (now - new Date(d).getTime()) / 1000));
/** "just now", "4 min ago", "11 Dec" (last seen …) */
const seenText = (d, now) => { const t = relTime(d, now); return t === 'Just now' ? 'just now' : t; };
const istDayOf = (d) => new Date(new Date(d).getTime() + 19800000).toISOString().slice(0, 10);
const dayLabel = (day, today) => {
  const d = new Date(`${day}T00:00:00Z`);
  const s = d.toLocaleDateString('en-GB', { timeZone: 'UTC', weekday: 'short', day: '2-digit', month: 'short', year: 'numeric' }).replace(',', '');
  return day === today ? `Today, ${s}` : s;
};
/** Today, Mon 14 Dec 2026 · This week · 14 – 20 Dec · Dec 2026 · 7 Dec – 11 Dec 2026 */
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
const STATE_LABEL = { active: 'Active', idle: 'Idle', locked: 'Locked', logged_out: 'Logged out', sleep: 'Asleep', offline: 'No data' };
const STATE_DOT = { active: 'bg-fill-working', idle: 'bg-fill-idle', locked: 'bg-[#475467]', logged_out: 'bg-[#D0D5DD]', sleep: 'bg-[#C4B5FD]' };
const ALERT_TEXT = { agent_offline: 'Stopped reporting', agent_stopped: 'Agent stopped' };

export async function generateMetadata({ params }) {
  const { id } = await params;
  const { rows: [e] } = await pool.query('SELECT name FROM public.employees WHERE id::text = $1', [id]).catch(() => ({ rows: [] }));
  return { title: `${e?.name ?? 'Employee'} · People · Samarveer Monitoring` };
}

export default async function PersonPage({ params, searchParams }) {
  const { id } = await params;
  const sp = await searchParams;
  const one = (k) => (Array.isArray(sp[k]) ? sp[k][0] : sp[k]) || '';
  let data;
  try {
    const today = new Date(Date.now() + 19800000).toISOString().slice(0, 10);
    const want = DAY.test(one('day')) && one('day') <= today ? one('day') : today;
    data = await employeeDay(pool, id, want);
  } catch (err) {
    if (err.statusCode === 404) notFound();
    throw err;
  }
  const { employee: e, status, pc, totals: t, today, day } = data;
  const tab = TABS.includes(one('tab')) ? one('tab') : 'overview';
  const now = new Date(data.now).getTime();
  const isToday = day === today;
  const dayStartMs = new Date(data.dayStart).getTime();
  const qs = (patch) => {
    const next = new URLSearchParams({ ...(day !== today ? { day } : {}), ...(tab !== 'overview' ? { tab } : {}), ...patch });
    for (const [k, v] of [...next]) if (!v || (k === 'tab' && v === 'overview')) next.delete(k);
    return next.size ? `?${next}` : '';
  };

  // ---- data for the tab on screen
  const win = SHOT_HOURS[one('win')] ? one('win') : '24h';
  const shotLimit = Math.min(720, Math.max(60, Number.parseInt(one('n'), 10) || 60));
  // The queries below don't depend on each other: they start together and are awaited once (each round trip to the
  // database is ~150 ms from the VPS, so waiting for them one by one added up to most of the page's load time).
  const shotCountP = pool.query(
    `SELECT COUNT(*)::int AS n, (COUNT(*) FILTER (WHERE captured_at >= NOW() - make_interval(hours => $2)))::int AS "inWin"
       FROM monitoring.screenshots WHERE employee_id = $1 AND captured_at >= NOW() - INTERVAL '24 hours'`, [e.id, SHOT_HOURS[win]]);
  // Alerts & audit: a window of 7 / 30 / 90 days ending today, or `ao` windows earlier
  const rangeDays = [7, 30, 90].includes(Number(one('ar'))) ? Number(one('ar')) : 30;
  const rangeOffset = Math.max(0, Math.min(36, Number.parseInt(one('ao'), 10) || 0));
  const addDays = (d, n) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
  const rangeTo = addDays(today, -rangeOffset * rangeDays);
  const rangeFrom = addDays(rangeTo, -(rangeDays - 1));
  const rangeStart = new Date(Date.parse(`${rangeFrom}T00:00:00+05:30`));
  const rangeEnd = new Date(Date.parse(`${addDays(rangeTo, 1)}T00:00:00+05:30`));
  const rangeLabel = rangeOffset === 0 ? `Last ${rangeDays} days`
    : `${new Date(`${rangeFrom}T00:00:00Z`).toLocaleDateString('en-GB', { timeZone: 'UTC', day: 'numeric', month: 'short' })} – ${new Date(`${rangeTo}T00:00:00Z`).toLocaleDateString('en-GB', { timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric' })}`;
  // open alerts (last 30 days) for the tab badge; the Alerts tab uses its own window
  const badgeFrom = addDays(today, -29);
  const alertsP = Promise.all([
    personAlerts(pool, e.id, { from: badgeFrom, to: today }),
    tab === 'alerts' && !(rangeDays === 30 && rangeOffset === 0) ? personAlerts(pool, e.id, { from: rangeFrom, to: rangeTo }) : null,
    tab === 'devices' ? assignmentHistory(pool, e.id) : [],
    tab === 'devices' ? listDevices(pool) : [],
  ]);
  const currentPcs = data.devices.filter((d) => d.current && !d.archived);
  const pcShotsP = tab === 'devices' ? Promise.all(currentPcs.map(async (d) => {
    const [last] = await listScreenshots(pool, { deviceId: d.id, employeeId: e.id, limit: 1 });
    const { rows: [{ n }] } = await pool.query(
      `SELECT COUNT(*)::int AS n FROM monitoring.screenshots WHERE device_id = $1 AND employee_id = $2 AND captured_at >= $3`,
      [d.id, e.id, new Date(Date.parse(`${today}T00:00:00+05:30`))]);
    const bucket = process.env.S3_BUCKET;
    const src = last && bucket ? await presignScreenshotView(s3, bucket, last.s3_key).catch(() => null) : null;
    return { last, today: n, src };
  })) : Promise.resolve([]);
  const tabDataP = Promise.all([
    tab === 'overview' ? listScreenshots(pool, { employeeId: e.id, limit: 1 }) : [],
    tab === 'screenshots' ? listScreenshots(pool, { employeeId: e.id, from: new Date(now - SHOT_HOURS[win] * 3600000), limit: shotLimit + 1 }) : [],
    tab === 'overview' && pc ? deviceEvents(pool, pc.id, day, { limit: 1 }) : null,
    tab === 'alerts' ? personAudit(pool, e.id, { from: rangeStart, to: rangeEnd }) : [],
  ]);
  // Performance: Day / Week / Month / Custom around the chosen day
  let perfPeriod = null;
  if (tab === 'performance') {
    const mode = ['day', 'week', 'month', 'custom'].includes(one('pm')) ? one('pm') : 'day';
    try {
      perfPeriod = resolvePerfPeriod({ mode, day, from: one('from'), to: one('to') }, today);
    } catch {
      perfPeriod = resolvePerfPeriod({ mode: 'week', day }, today);
      perfPeriod = resolvePerfPeriod({ mode: 'custom', from: perfPeriod.from, to: perfPeriod.to > today ? today : perfPeriod.to }, today);
    }
  }
  const perfP = perfPeriod ? employeePerformance(pool, e.id, perfPeriod) : Promise.resolve(null);
  const [{ rows: [{ n: shots24h, inWin }] }, [badgeAlerts, rangeAlerts, history, allPcs], pcShots, [latestShot, shots, events, audit], perf] =
    await Promise.all([shotCountP, alertsP, pcShotsP, tabDataP, perfP]);
  const alertsData = rangeAlerts ?? badgeAlerts;
  const bucket = process.env.S3_BUCKET;
  const sign = async (s) => (bucket ? presignScreenshotView(s3, bucket, s.s3_key).catch(() => null) : null);
  const latestSrc = latestShot[0] ? await sign(latestShot[0]) : null;
  const shotItems = await Promise.all(shots.slice(0, shotLimit).map(async (s) => {
    const h = Number(fmtTime(s.captured_at).slice(0, 2));
    return {
      id: s.id, time: fmtTime(s.captured_at), pc: s.machine_name, src: await sign(s),
      hourGroup: `${String(h).padStart(2, '0')}:00 – ${String((h + 1) % 24).padStart(2, '0')}:00${istDayOf(s.captured_at) === today ? '' : ` · ${fmtDate(s.captured_at)}`}`,
      fullTime: `${fmtDate(s.captured_at)}, ${fmtTime(s.captured_at)} IST`,
      resolution: s.width ? `${s.width}×${s.height}` : '—',
    };
  }));
  const shotEvery = Math.round(screenshotSettings().screenshotIntervalSeconds / 60);
  const canLive = Boolean(pc && pc.online && liveSettings().liveEnabled);

  // ---- attention banner
  const attention = data.attention.map((a) => ({
    not_reporting: `Not reporting for ${ago(a.since, now)}`,
    stopped: 'The agent was stopped on this PC',
    idle: `Idle for ${ago(a.since, now)}, over the ${a.limitMinutes}m limit`,
    low_productivity: `Productivity ${pct(a.productivity)}, below ${a.limit}% today`,
    update: `Agent v${a.version} is out of date (latest v${a.latest})`,
  }[a.kind]));

  // ---- work summary, timeline, activity periods (shared with Devices -> PC)
  const sessionsText = data.sessions.length
    ? `${data.sessions.length} on ${[...new Set(data.sessions.map((x) => x.machine_name))].join(', ')}`
    : '—';
  const lastActiveIsNow = isToday && (status.group === 'working' || status.group === 'idle');
  const view = buildDay({ periods: data.periods, totals: t, status, isToday, now, dayStartMs });

  const tabBtn = (k, label, count) => (
    <Link key={k} href={`/people/${e.id}${qs({ tab: k })}`} aria-current={tab === k ? 'page' : undefined}
      className={`inline-flex items-center gap-sm pb-md border-b-2 font-label text-label-lg whitespace-nowrap ${tab === k ? 'border-light-text text-light-text' : 'border-transparent text-light-text-muted hover:text-light-text'}`}>
      {label}{count ? <span className="px-sm rounded-full bg-light-surface-muted border border-light-border font-label text-[11px] leading-[16px] text-light-text-muted tabular-nums">{count}</span> : null}
    </Link>
  );
  const exportHref = (format) => `/api/reports/export?${new URLSearchParams({ format, report: 'daily-activity', period: 'day', date: day, employee: e.id, status: 'all' })}`;

  return (
    <main className="flex-1 w-full max-w-[1600px] mx-auto px-base md:px-2xl py-xl flex flex-col gap-lg">
      {isToday && <AutoRefresh seconds={30} />}
      <div>
        <Link href="/people" className="inline-flex items-center gap-sm px-md py-sm rounded-md border border-light-border bg-light-surface font-label text-label-md text-light-text hover:bg-light-surface-muted">
          <ArrowLeft className="w-base h-base" aria-hidden="true" />Back to People
        </Link>
      </div>

      {/* Header */}
      <Card className="p-lg flex flex-col gap-lg">
        <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-base">
          <div className="flex items-center gap-base min-w-0">
            <span className="scale-[1.75] origin-left mr-[28px]"><Avatar name={e.name} initials={initials(e.name)} /></span>
            <div className="min-w-0">
              <h1 className="font-display text-[26px] leading-[32px] font-bold text-light-text truncate">{e.name}</h1>
              <p className="font-body text-body-md text-light-text-muted">
                {[e.title, e.department ?? 'No department'].filter(Boolean).join(' · ')}{e.isActive ? '' : ' · inactive in HRMS'}
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-sm">
            {canLive ? (
              <Link href={`/devices/${pc.id}/live`} className="inline-flex items-center gap-sm px-base py-sm rounded-md bg-light-primary text-light-on-primary font-label text-label-md hover:opacity-90">
                <PlaySquare className="w-base h-base" aria-hidden="true" />Live view
              </Link>
            ) : (
              <span title={!pc ? 'No PC assigned' : !pc.online ? 'The PC is offline' : 'Live view is turned off'}
                className="inline-flex items-center gap-sm px-base py-sm rounded-md bg-light-primary/40 text-light-on-primary font-label text-label-md cursor-not-allowed">
                <PlaySquare className="w-base h-base" aria-hidden="true" />Live view
              </span>
            )}
            <RequestScreenshotButton deviceId={pc?.id} disabled={!pc?.online}
              className="px-base py-sm rounded-md border border-light-border bg-light-surface font-label text-label-md text-light-text hover:bg-light-surface-muted" />
            <a href={exportHref('pdf')} className="px-base py-sm rounded-md border border-light-border bg-light-surface font-label text-label-md text-light-text hover:bg-light-surface-muted">Download report</a>
            <MoreMenu items={[
              ...(pc ? [{ href: `/devices/${pc.id}`, label: `Open ${pc.name}` }] : []),
              { href: exportHref('xlsx'), label: 'Download report (Excel)' },
              { href: `/reports?${new URLSearchParams({ report: 'working-hours', period: 'week', employee: e.id, status: 'all' })}`, label: 'Open in Reports' },
            ]} />
          </div>
        </div>
        <dl className="grid grid-cols-2 lg:grid-cols-4 gap-base pt-lg border-t border-light-border lg:divide-x divide-light-border">
          <div>
            <dt className="font-body text-body-sm text-light-text-muted">Status now</dt>
            <dd className="mt-xs flex items-center gap-sm">
              <StatusPill group={status.group} />
              <span className="font-body text-body-md text-light-text-muted">
                {status.group === 'offline' ? (status.lastSeen ? `last seen ${istDayOf(status.lastSeen) === today ? fmtTime(status.lastSeen) : fmtDayTime(status.lastSeen)}` : '') : status.since ? `for ${ago(status.since, now)}` : ''}
              </span>
            </dd>
          </div>
          <div className="lg:pl-base">
            <dt className="font-body text-body-sm text-light-text-muted">Employee ID</dt>
            <dd className="mt-xs font-label text-label-lg text-light-text">{e.employeeNo ?? '—'}</dd>
          </div>
          <div className="lg:pl-base">
            <dt className="font-body text-body-sm text-light-text-muted">Assigned PC</dt>
            <dd className="mt-xs flex items-center gap-sm font-label text-label-lg text-light-text">
              {pc ? (<>{pc.name}<span className="inline-flex items-center gap-xs font-body text-body-md text-light-text-muted"><span className={`w-[7px] h-[7px] rounded-full ${pc.online ? 'bg-fill-working' : 'bg-fill-offline'}`} aria-hidden="true" />{pc.online ? 'Online' : 'Offline'}</span></>) : <span className="text-light-text-muted font-normal">Not assigned</span>}
            </dd>
          </div>
          <div className="lg:pl-base">
            <dt className="font-body text-body-sm text-light-text-muted">Branch</dt>
            <dd className="mt-xs font-label text-label-lg text-light-text">{e.branch ?? '—'}</dd>
          </div>
        </dl>
      </Card>

      {/* Needs attention */}
      {attention.length > 0 && (
        <div role="status" className="rounded-lg bg-[#1F2329] text-white px-lg py-md flex flex-col sm:flex-row sm:items-center gap-md">
          <span className="inline-flex items-center justify-center w-[32px] h-[32px] rounded-md bg-[#FEF3C7] text-status-idle-text font-bold shrink-0" aria-hidden="true">!</span>
          <div className="flex-1 min-w-0">
            <p className="font-label text-label-lg">{attention.length === 1 ? '1 thing needs attention' : `${attention.length} things need attention`}</p>
            <p className="font-body text-body-sm text-white/70">{attention.join(' · ')}</p>
          </div>
          {data.openAlertIds.length > 0 && <AckAllButton ids={data.openAlertIds} />}
        </div>
      )}

      {/* Tabs + day */}
      <div className="flex flex-col 2xl:flex-row 2xl:items-end 2xl:justify-between gap-base border-b border-light-border">
        <nav aria-label="Employee sections" className="flex gap-xl -mb-px overflow-x-auto overflow-y-hidden pt-[2px] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {tabBtn('overview', 'Overview')}
          {tabBtn('performance', 'Performance')}
          {tabBtn('screenshots', 'Screenshots', shots24h)}
          {tabBtn('devices', 'Devices', currentPcs.length)}
          {tabBtn('alerts', 'Alerts & audit', badgeAlerts.open)}
        </nav>
        <div className="pb-md h-[54px] shrink-0 flex items-end 2xl:justify-end">
          {tab === 'performance' && perfPeriod
            ? <PerfPicker mode={perfPeriod.mode} anchor={perfPeriod.anchor} from={perfPeriod.from} to={perfPeriod.to} today={today}
                label={perfLabel(perfPeriod, today)} canNext={perfPeriod.to < today} />
            : tab === 'screenshots' ? <ShotWindow value={win} />
            : tab === 'alerts' ? <RangePicker days={rangeDays} offset={rangeOffset} label={rangeLabel} />
            : tab === 'devices' ? null
            : <DayPicker day={day} today={today} label={dayLabel(day, today)} />}
        </div>
      </div>

      {tab === 'overview' && (
        <>
          <WorkSummary totals={t} target={data.productivityTarget} isToday={isToday} day={day} lastActiveIsNow={lastActiveIsNow} sessionsText={sessionsText} />
          <TimelineCard view={view} isToday={isToday} now={now} />
          <div className="grid grid-cols-1 xl:grid-cols-[1.6fr_1fr] gap-lg items-start">
            <ActivityPeriods view={view} day={day} dayStartMs={dayStartMs} idleLimitMinutes={data.idleLimitMinutes}
              footer={{ firstSession: data.sessions[0], eventsHref: pc && events ? `/devices/${pc.id}?tab=info&day=${day}` : null, eventsTotal: events?.total }} />
            <div className="flex flex-col gap-lg">
              <LatestShotCard shot={latestShot[0] ?? null} src={latestSrc} count={shots24h} allHref={`/people/${e.id}?tab=screenshots`}
                requestDeviceId={pc?.id} canRequest={Boolean(pc?.online)} everyMin={shotEvery} now={now} />

              <Card className="p-lg flex flex-col gap-md">
                <div className="flex items-center justify-between gap-sm">
                  <h2 className="font-title text-[17px] font-semibold text-light-text">Assigned PC</h2>
                  {pc && <Link href={`/devices/${pc.id}`} className="font-label text-label-md text-light-primary hover:underline">Open device →</Link>}
                </div>
                {pc ? (
                  <>
                    <div className="flex items-center gap-md">
                      <span className="inline-flex items-center justify-center w-[40px] h-[40px] rounded-md bg-light-surface-muted border border-light-border shrink-0"><Monitor className="w-base h-base text-light-text-muted" aria-hidden="true" /></span>
                      <div className="min-w-0">
                        <p className="font-label text-label-lg text-light-text">{pc.name}</p>
                        <p className="flex items-center gap-xs font-body text-body-sm text-light-text-muted">
                          <span className={`w-[7px] h-[7px] rounded-full ${pc.online ? 'bg-fill-working' : 'bg-fill-offline'}`} aria-hidden="true" />
                          {pc.kind === 'not_reporting' ? 'Offline · not reporting' : pc.kind === 'update' ? `${pc.online ? 'Online' : 'Offline'} · agent update needed` : pc.online ? 'Online · reporting normally' : 'Offline'}
                        </p>
                      </div>
                    </div>
                    <dl className="grid grid-cols-2 gap-md">
                      {[['OS', osNames(pc.osVersion).full], ['Last seen', relTime(pc.lastSeen, now)], ['Windows user', (pc.windowsUser ?? '—').replace(/^.*\\/, '')], ['Agent', pc.agentVersion ? `v${String(pc.agentVersion).replace(/\+.*$/, '')}` : '—']].map(([l, v]) => (
                        <div key={l}><dt className="font-body text-body-sm text-light-text-muted">{l}</dt><dd className="font-body text-body-md text-light-text">{v}</dd></div>
                      ))}
                    </dl>
                  </>
                ) : <p className="font-body text-body-md text-light-text-muted">No PC is assigned to {e.name} right now. Assign one in Devices.</p>}
              </Card>
            </div>
          </div>
        </>
      )}

      {tab === 'performance' && perf && <PerformanceTab perf={perf} isToday={isToday} />}

      {tab === 'screenshots' && (
        <ScreenshotsTab name={e.name} pc={pc ? { id: pc.id, online: pc.online } : null}
          data={{ items: shotItems, hasMore: shots.length > shotLimit, n: shotLimit, total: inWin, window: win, everyMin: shotEvery,
            pcs: [...new Set(shotItems.map((x) => x.pc))] }} />
      )}

      {tab === 'devices' && (() => {
        const byId = new Map(allPcs.map((d) => [d.id, d]));
        const seen = (d) => seenText(d, now);
        const assignable = allPcs.filter((d) => d.status !== 'disabled' && !currentPcs.some((c) => c.id === d.id))
          .map((d) => ({ id: d.id, name: d.machine_name, assignee: d.employee_name ?? null }));
        return (
          <>
            <Card className="p-lg flex flex-col gap-base">
              <div className="flex flex-wrap items-start justify-between gap-sm">
                <div>
                  <h2 className="font-title text-[17px] font-semibold text-light-text">Assigned PCs</h2>
                  <p className="font-body text-body-sm text-light-text-muted">
                    {currentPcs.length ? `${currentPcs.length} PC${currentPcs.length === 1 ? '' : 's'} · time from every assigned PC is added together` : 'No PC assigned right now'}
                  </p>
                </div>
                <AssignPcButton employeeId={e.id} name={e.name} pcs={assignable} />
              </div>
              {currentPcs.length === 0 && <p className="py-lg text-center font-body text-body-md text-light-text-muted">Assign a PC to start monitoring {e.name} again. Past time and history stay as they are.</p>}
              {currentPcs.map((d, i) => {
                const full = byId.get(d.id);
                const shot = pcShots[i]?.last;
                const src = pcShots[i]?.src ?? null;
                const alertKind = data.alerts.find((a) => a.deviceId === d.id && !a.resolvedAt)?.kind;
                const assigned = history.find((h) => h.kind === 'assigned' && h.deviceId === d.id && Math.abs(new Date(h.at) - new Date(d.from)) < 1000);
                const outdated = pc?.id === d.id && pc.kind === 'update';
                return (
                  <div key={d.id} className="rounded-lg border border-light-border p-base grid grid-cols-1 lg:grid-cols-[300px_1fr] gap-lg">
                    <div className="relative aspect-video rounded-md overflow-hidden bg-light-surface-muted border border-light-border">
                      {shot ? (
                        <>
                          <SafeImg src={src} alt={`Latest screenshot of ${d.name}`} className="w-full h-full object-cover object-top"
                            fallback={<div className="w-full h-full flex items-center justify-center font-body text-body-sm text-light-text-muted">Image unavailable</div>} />
                          <span className="absolute left-sm bottom-sm px-sm py-[2px] rounded bg-black/75 text-white font-label text-label-sm">{fmtTime(shot.captured_at)} · {relTime(shot.captured_at, now)}</span>
                        </>
                      ) : <div className="w-full h-full flex items-center justify-center p-base text-center font-body text-body-sm text-light-text-muted">No screenshot in the last 24 hours</div>}
                    </div>
                    <div className="flex flex-col gap-base min-w-0">
                      <div className="flex flex-wrap items-start justify-between gap-sm pb-base border-b border-light-border">
                        <div className="flex items-center gap-md min-w-0">
                          <span className="inline-flex items-center justify-center w-[40px] h-[40px] rounded-md bg-light-surface-muted border border-light-border shrink-0"><Monitor className="w-base h-base text-light-text-muted" aria-hidden="true" /></span>
                          <div className="min-w-0">
                            <p className="font-title text-[17px] font-semibold text-light-text">{d.name}</p>
                            <p className="flex items-center gap-xs font-body text-body-sm text-light-text-muted">
                              <span className={`w-[7px] h-[7px] rounded-full ${d.online ? 'bg-fill-working' : 'bg-fill-offline'}`} aria-hidden="true" />
                              {alertKind === 'agent_offline' ? `Offline · not reporting · last seen ${seen(d.lastSeen)}`
                                : alertKind === 'agent_stopped' ? 'Agent stopped'
                                  : d.online ? `Online · reporting normally · last seen ${seen(d.lastSeen)}` : `Offline · last seen ${seen(d.lastSeen)}`}
                            </p>
                          </div>
                        </div>
                        <div className="flex gap-sm">
                          <Link href={`/devices/${d.id}`} className="px-base py-sm rounded-md border border-light-border bg-light-surface font-label text-label-md text-light-text hover:bg-light-surface-muted">Open device</Link>
                          <UnassignButton deviceId={d.id} pcName={d.name} name={e.name} />
                        </div>
                      </div>
                      <dl className="grid grid-cols-2 md:grid-cols-3 gap-x-lg gap-y-md">
                        {[
                          ['OS', osNames(d.osVersion).full],
                          ['Windows user', (full?.windows_user ?? '—').replace(/^.*\\/, '')],
                          ['Agent', d.agentVersion ? `v${String(d.agentVersion).replace(/\+.*$/, '')} · ${outdated ? 'update available' : 'up to date'}` : '—'],
                          ['Location', full?.location || '—'],
                          ['Registered', full?.registered_at ? fmtDate(full.registered_at) : '—'],
                          ['Device ID', <CopyId key="id" value={d.id} />],
                          ['Tags', full?.tags?.length ? full.tags.join(', ') : '—'],
                          ['Assigned', `${fmtDate(d.from)}${assigned?.by ? ` by ${assigned.by}` : ''}`],
                          ['Screenshots today', String(pcShots[i]?.today ?? 0)],
                        ].map(([l, v]) => (
                          <div key={l} className="min-w-0">
                            <dt className="font-body text-body-sm text-light-text-muted">{l}</dt>
                            <dd className={`font-body text-body-md truncate ${l === 'Agent' && outdated ? 'text-status-idle-text' : 'text-light-text'}`}>{v}</dd>
                          </div>
                        ))}
                      </dl>
                    </div>
                  </div>
                );
              })}
            </Card>

            <Card className="p-lg flex flex-col">
              <h2 className="font-title text-[17px] font-semibold text-light-text">Assignment history</h2>
              <p className="font-body text-body-sm text-light-text-muted">Newest first</p>
              {history.length === 0 ? <p className="py-lg font-body text-body-md text-light-text-muted">No assignments yet.</p> : (
                <ul className="mt-sm divide-y divide-light-border">
                  {history.map((h, i) => (
                    <li key={i} className="grid grid-cols-[150px_16px_1fr] items-start gap-md py-md">
                      <span className="font-body text-body-md text-light-text-muted tabular-nums">{fmtDate(h.at)}, {fmtTime(h.at)}</span>
                      <span className={`mt-[7px] w-[8px] h-[8px] rounded-full ${h.kind === 'assigned' ? 'bg-fill-working' : 'bg-light-text-muted/50'}`} aria-hidden="true" />
                      <span className="min-w-0">
                        <span className="block font-label text-label-lg text-light-text">{h.kind === 'assigned' ? 'Assigned' : 'Unassigned'} {h.pcName}</span>
                        <span className="block font-body text-body-sm text-light-text-muted">
                          {[h.note, h.kind === 'unassigned' && h.to ? `moved to ${h.to}` : null, h.kind === 'assigned' && h.from ? `from ${h.from}` : null,
                            h.by ? `by ${h.by}` : (h.kind === 'unassigned' ? 'PC uninstalled or archived' : null)].filter(Boolean).join(' · ')}
                        </span>
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          </>
        );
      })()}

      {tab === 'alerts' && (() => {
        const rows = alertRows(alertsData.alerts, today);
        const auditList = auditRows(audit, today);
        return (
          <>
            <PersonAlertList employeeId={e.id} rows={rows} />
            <PersonAudit rows={auditList} rangeLabel={rangeLabel.toLowerCase().startsWith('last') ? `the ${rangeLabel.toLowerCase()}` : rangeLabel} />
          </>
        );
      })()}
    </main>
  );
}

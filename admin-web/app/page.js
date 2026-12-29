import Link from 'next/link';
import { AlertTriangle, ChevronDown, ChevronRight, Monitor } from 'lucide-react';
import { dashboardOverview, istDayBounds, openAlertsCount } from '@monitoring/core';
import { pool } from '@/lib/server';
import { dashboardParams } from '@/lib/dashboardParams';
import { dur, fmtTime, initials } from '@/lib/format';
import AlertAckButton from '@/components/AlertAckButton';
import AutoRefresh from './auto-refresh';
import DashboardFilters from './_dashboard/filters';
import TeamCard from './_dashboard/team-card';
import { Avatar, Card, Dot, FILL, LABEL, StackBar, StatusPill } from './_dashboard/ui';

export const dynamic = 'force-dynamic';

// Dashboard (design: Samarveer Monitoring / Main.jpg). Data: dashboardOverview() in server-core, also served as
// JSON by GET /api/dashboard. Refreshed every 15 s.

const TZ = 'Asia/Kolkata';
const pct = (v) => (v === null || v === undefined ? '—' : `${v.toFixed(1)}%`);
const prodClass = (v) => (v === null ? 'text-light-text-muted' : v < 50 ? 'text-light-danger' : v < 60 ? 'text-status-idle-text' : 'text-light-text');
const dayMonth = (d) => new Date(d).toLocaleDateString('en-GB', { timeZone: TZ, day: '2-digit', month: 'short' });
const istDayOf = (d) => new Date(new Date(d).getTime() + 19800000).toISOString().slice(0, 10);
/** 14:05 today, "yesterday 20:13" or "11 Dec 20:13". */
function when(d, today) {
  if (!d) return '—';
  const day = istDayOf(d);
  if (day === today) return fmtTime(d);
  const y = new Date(Date.parse(`${today}T00:00:00Z`) - 86400000).toISOString().slice(0, 10);
  return day === y ? `yesterday ${fmtTime(d)}` : `${dayMonth(d)} ${fmtTime(d)}`;
}
const sinceText = (d, today) => {
  if (!d) return '';
  const day = istDayOf(d);
  const y = new Date(Date.parse(`${today}T00:00:00Z`) - 86400000).toISOString().slice(0, 10);
  return day === today ? `since ${fmtTime(d)}` : day === y ? 'since yesterday' : `since ${dayMonth(d)}`;
};
const long = (sec) => (sec >= 86400 ? `${Math.floor(sec / 86400)}d ${Math.floor((sec % 86400) / 3600)}h` : dur(sec));
const ago = (d, now) => long(Math.max(0, (now - new Date(d).getTime()) / 1000));

const PERIOD_TEXT = {
  today: { title: 'Today so far', atWork: 'At work today', notIn: 'not in yet today', team: 'At work' },
  week: { title: 'This week so far', atWork: 'At work this week', notIn: 'not seen this week', team: 'This week' },
  month: { title: 'This month so far', atWork: 'At work this month', notIn: 'not seen this month', team: 'This month' },
  custom: { title: 'Selected period', atWork: 'At work', notIn: 'not seen in this period', team: 'At work' },
};

export default async function DashboardPage({ searchParams }) {
  const sp = await searchParams;
  const one = (k) => (Array.isArray(sp[k]) ? sp[k][0] : sp[k]) || '';
  const { tab, period, dept, today } = dashboardParams(one);
  const [o, openAlerts] = await Promise.all([dashboardOverview(pool, { period, dept }), openAlertsCount(pool).catch(() => null)]);
  const now = new Date(o.now).getTime();
  const text = PERIOD_TEXT[tab];
  const r = o.rightNow;
  const t = o.periodTotals;
  const deptName = dept === 'none' ? 'No department' : o.departmentsList.find((d) => d.id === dept)?.name;
  const reportQs = (extra = {}) => new URLSearchParams({
    ...(tab === 'today' ? { period: 'day', date: today } : tab === 'custom' ? { period: 'range', from: period.from, to: period.to } : { period: tab }),
    ...extra,
  }).toString();

  // ---- team rows (timeline window 08:00-20:00 IST, widened if anyone worked outside it)
  const [dayStart] = istDayBounds(today);
  const ds = dayStart.getTime();
  let [lo, hi] = o.timelineHours;
  // A day's bar shows time at work (working / idle) and the breaks in between; sleep and the hours before the first
  // or after the last moment at work (overnight sign-out) are left empty.
  const bars = new Map(o.people.map((p) => {
    const work = p.timeline.filter((s) => s.group === 'working' || s.group === 'idle');
    if (!work.length) return [p.id, []];
    const first = work[0].start.getTime();
    const last = p.group === 'break' ? now : work.at(-1).end.getTime();
    const segs = p.timeline.filter((s) => s.state !== 'sleep' && (s.group !== 'break' || (s.end.getTime() > first && s.start.getTime() < last)))
      .map((s) => (s.group === 'break' ? { ...s, start: new Date(Math.max(first, s.start.getTime())), end: new Date(Math.min(last, s.end.getTime())) } : s));
    return [p.id, segs];
  }));
  for (const p of o.people) for (const s of bars.get(p.id)) {
    lo = Math.min(lo, Math.floor((s.start.getTime() - ds) / 3600000));
    hi = Math.max(hi, Math.ceil((s.end.getTime() - ds) / 3600000));
  }
  lo = Math.max(0, lo); hi = Math.min(24, hi);
  const w0 = ds + lo * 3600000; const span = (hi - lo) * 3600000;
  const toPct = (ms) => Math.min(100, Math.max(0, ((ms - w0) * 100) / span));
  const step = hi - lo > 12 ? 6 : 4;
  const ticks = [];
  for (let h = lo; h <= hi; h += step) ticks.push({ label: `${String(h).padStart(2, '0')}:00`, pct: toPct(ds + h * 3600000) });
  const nowPct = now >= w0 && now <= w0 + span ? toPct(now) : null;

  const teamRows = o.people.map((p) => {
    let statusNote;
    if (p.group === 'offline') {
      const seen = p.lastSeen ?? p.since;
      if (!seen) statusNote = 'never reported';
      else if (istDayOf(seen) !== today) statusNote = `last seen ${dayMonth(seen)}`;
      else statusNote = p.notReporting ? `${ago(seen, now)} · not reporting` : `since ${fmtTime(seen)}`;
    } else statusNote = p.since ? `for ${ago(p.since, now)}` : '';
    return {
      id: p.id, deviceId: p.deviceId, name: p.name, initials: initials(p.name), department: p.department ?? 'No department',
      group: p.group, statusNote,
      segments: bars.get(p.id).filter((s) => s.group !== 'offline' && s.end - s.start >= 60000).map((s) => ({
        group: s.group, left: toPct(s.start.getTime()), width: Math.max(0.4, toPct(s.end.getTime()) - toPct(s.start.getTime())),
        title: `${LABEL[s.group]} ${fmtTime(s.start)}–${fmtTime(s.end)}`,
      })),
      timelineLabel: p.inToday ? `Today: at work ${dur(p.timeline.filter((s) => s.group === 'working' || s.group === 'idle').reduce((a, s) => a + (s.end - s.start) / 1000, 0))}` : 'No activity today',
      atWork: p.working ? dur(p.working) : '—', days: p.days, productivity: pct(p.productivity), prodClass: prodClass(p.productivity),
    };
  });

  // ---- alerts (stored first, then worked out), five on the card
  const alertRows = o.alerts.map((a) => {
    if (a.alertId) {
      const pc = o.devices.list.find((d) => d.id === a.deviceId);
      return { ...a, dot: 'offline', sub: `${a.pcName} · last seen ${when(pc?.lastSeen ?? a.raisedAt, today)}`, action: 'ack' };
    }
    if (a.key === 'offline-before-today') {
      const s = sinceText(a.lastSeen, today);
      return { ...a, dot: 'offline', title: a.count === 1 ? `${a.pcName} offline ${s}` : `${a.count} PCs offline ${s.replace('since', 'since before')}`.replace('since before yesterday', 'since yesterday'),
        sub: `Last seen ${when(a.lastSeen, today)}`, href: a.deviceId ? `/devices/${a.deviceId}` : '/devices', action: 'View' };
    }
    if (a.key.startsWith('idle-')) {
      return { ...a, dot: 'idle', title: `${a.name} idle for ${ago(a.since, now)}`, sub: `${a.department ?? 'No department'} · since ${fmtTime(a.since)}`, href: `/devices/${a.deviceId}`, action: 'View' };
    }
    if (a.key === 'low-productivity') {
      return { ...a, dot: 'idle', title: a.count === 1 ? `${a.name} below 50% productivity` : `${a.count} people below 50% productivity`, sub: 'Today so far',
        href: `/reports?${new URLSearchParams({ report: 'productivity', period: 'day', date: today })}`, action: 'View' };
    }
    return { ...a, dot: 'muted', title: `${a.count} PC${a.count === 1 ? '' : 's'} need${a.count === 1 ? 's' : ''} an agent update`, sub: `Oldest on v${a.version} · newest is v${a.latest}`, href: '/devices', action: 'Fix' };
  });

  // ---- devices: five, problems first; the first one with a stored alert is open
  const pcs = o.devices.list.slice(0, 5).map((d) => {
    const a = d.alerts[0];
    let detail = null;
    if (a) {
      detail = a.kind === 'agent_stopped'
        ? { title: `Agent stopped ${sinceText(a.raisedAt, today).replace('since', 'at')}`, body: 'The monitoring service was stopped on this PC (not by a Windows shutdown). Restart the PC, or reinstall the Samarveer agent.' }
        : { title: `Not reporting ${sinceText(d.lastSeen ?? a.raisedAt, today)}`,
            body: `No data received for ${ago(d.lastSeen ?? a.raisedAt, now)}${d.employeeName ? ` from ${d.employeeName}'s PC` : ''}. Check the PC's power and network connection, or restart the Samarveer agent.` };
    }
    const issues = [...d.alerts.map((x) => (x.kind === 'agent_stopped' ? 'Agent stopped' : 'Not reporting')), ...(d.employeeId ? [] : ['Not assigned']), ...(d.outdated ? [`Agent v${d.agentVersion} is outdated`] : [])];
    return { ...d, detail, alertId: a?.id ?? null, issuesTitle: issues.join(' · ') };
  });
  let openedOne = false;

  return (
    <main className="flex-1 w-full max-w-[1600px] mx-auto px-base md:px-2xl py-xl flex flex-col gap-lg">
      <AutoRefresh seconds={15} />

      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-start lg:justify-between gap-base">
        <div>
          <h1 className="font-display text-[30px] leading-[38px] font-bold tracking-[-0.5px] text-light-text">Dashboard</h1>
          <div className="mt-xs flex flex-wrap items-center gap-md">
            <span className="font-body text-body-md text-light-text-muted">
              {`${new Date(now).toLocaleDateString('en-GB', { timeZone: TZ, weekday: 'long' })}, ${new Date(now).toLocaleDateString('en-GB', { timeZone: TZ, day: '2-digit', month: 'short', year: 'numeric' })}`}
            </span>
            <span className="inline-flex items-center gap-xs px-sm py-[2px] rounded-full bg-status-working-bg text-status-working-text font-label text-label-sm">
              <span className="w-[6px] h-[6px] rounded-full bg-fill-working animate-pulse" aria-hidden="true" />{`Live · updated ${fmtTime(now)}`}
            </span>
            {tab !== 'today' && <span className="font-body text-body-sm text-light-text-muted">{period.label}</span>}
          </div>
        </div>
        <DashboardFilters tab={tab} from={period.from} to={period.to} dept={dept} today={today}
          departments={o.departmentsList} hasNoDepartment={o.hasNoDepartment} />
      </div>

      {/* Right now + period totals */}
      <div className="grid grid-cols-1 xl:grid-cols-[minmax(320px,1fr)_2fr] gap-lg">
        <Card className="p-lg flex flex-col gap-base" aria-labelledby="now-h">
          <div className="flex items-center justify-between gap-sm">
            <h2 id="now-h" className="font-title text-[17px] font-semibold text-light-text">Right now</h2>
            {r.total > 0 && <span className="px-sm py-[2px] rounded-full bg-status-working-bg text-status-working-text font-label text-label-sm tabular-nums">{Math.round((r.online * 100) / r.total)}% online</span>}
          </div>
          <p className="flex items-baseline gap-sm">
            <span className="font-display text-[44px] leading-[48px] font-bold text-light-text tabular-nums">{r.online}</span>
            <span className="font-body text-[15px] text-light-text-muted">{`of ${r.total} employee${r.total === 1 ? '' : 's'} with a monitored PC online${deptName ? ` · ${deptName}` : ''}`}</span>
          </p>
          <StackBar counts={r} />
          <dl className="grid grid-cols-4 gap-sm">
            {['working', 'idle', 'break', 'offline'].map((g) => (
              <div key={g}>
                <dt className="flex items-center gap-xs font-body text-body-sm text-light-text-muted"><Dot group={g} />{LABEL[g]}</dt>
                <dd className="mt-xs font-display text-[22px] leading-[28px] font-semibold text-light-text tabular-nums">{r[g]}</dd>
              </div>
            ))}
          </dl>
        </Card>

        <Card className="p-lg flex flex-col gap-base" aria-labelledby="period-h">
          <h2 id="period-h" className="font-title text-[17px] font-semibold text-light-text">{text.title}</h2>
          <dl className="grid grid-cols-2 lg:grid-cols-4 gap-y-lg lg:divide-x divide-light-border">
            <div className="pr-base">
              <dt className="font-body text-body-sm text-light-text-muted">{text.atWork}</dt>
              <dd className="mt-sm"><span className="font-display text-[30px] leading-[36px] font-bold text-light-text tabular-nums">{t.atWork}</span> <span className="font-body text-body-md text-light-text-muted">of {r.total}</span></dd>
              <dd className="mt-xs font-body text-body-sm text-light-text-muted">
                {tab === 'today' && t.firstIn ? `First in ${fmtTime(t.firstIn)} · ` : ''}{t.notIn} {text.notIn}
              </dd>
            </div>
            <div className="lg:px-base">
              <dt className="font-body text-body-sm text-light-text-muted">Avg time at work</dt>
              <dd className="mt-sm font-display text-[30px] leading-[36px] font-bold text-light-text tabular-nums">{t.atWork ? dur(t.avgWorking) : '—'}</dd>
              <dd className="mt-xs font-body text-body-sm text-light-text-muted">per person · {dur(t.working)} in total</dd>
            </div>
            <div className="pr-base lg:px-base">
              <dt className="font-body text-body-sm text-light-text-muted">Avg idle time</dt>
              <dd className="mt-sm font-display text-[30px] leading-[36px] font-bold text-light-text tabular-nums">{t.atWork ? dur(t.avgIdle) : '—'}</dd>
              <dd className="mt-xs font-body text-body-sm text-light-text-muted">per person{t.idleShare !== null ? ` · ${Math.round(t.idleShare)}% of time at work` : ''}</dd>
            </div>
            <div className="lg:pl-base">
              <dt className="font-body text-body-sm text-light-text-muted">Productivity</dt>
              <dd className={`mt-sm font-display text-[30px] leading-[36px] font-bold tabular-nums ${t.productivity === null ? 'text-light-text-muted' : 'text-light-text'}`}>{pct(t.productivity)}</dd>
              <dd className="mt-sm relative h-[6px] rounded-full bg-fill-track" aria-hidden="true">
                <span className={`absolute inset-y-0 left-0 rounded-full ${t.productivity !== null && t.productivity < o.productivityTarget ? 'bg-fill-idle' : 'bg-fill-working'}`} style={{ width: `${Math.min(100, t.productivity ?? 0)}%` }} />
                <span className="absolute inset-y-[-3px] w-[2px] bg-light-text" style={{ left: `${o.productivityTarget}%` }} />
              </dd>
              <dd className={`mt-xs font-body text-body-sm ${t.productivity === null ? 'text-light-text-muted' : t.productivity >= o.productivityTarget ? 'text-status-working-text' : 'text-status-idle-text'}`}>
                {t.productivity === null ? `Target ${o.productivityTarget}%` : t.productivity >= o.productivityTarget ? `Above the ${o.productivityTarget}% target` : `Below the ${o.productivityTarget}% target`}
              </dd>
            </div>
          </dl>
        </Card>
      </div>

      {/* Team + alerts */}
      <div className="grid grid-cols-1 xl:grid-cols-[2fr_1fr] gap-lg items-start">
        <TeamCard rows={teamRows} ticks={ticks} nowPct={nowPct} showTimeline={tab === 'today'} atWorkLabel={text.team} />

        <Card className="p-lg flex flex-col" aria-labelledby="alerts-h">
          <div className="flex items-center justify-between gap-sm pb-sm">
            <h2 id="alerts-h" className="font-title text-[17px] font-semibold text-light-text">Needs attention now</h2>
            {alertRows.length > 0 && <span title={`${alertRows.length} need attention now`} className="px-sm py-[1px] rounded-full bg-status-offline-bg text-status-offline-text font-label text-label-sm tabular-nums">{alertRows.length}</span>}
          </div>
          {/* This card: what needs attention right now. The Alerts page / sidebar badge: everything open in the last 7 days. */}
          <p className="pb-sm font-body text-body-sm text-light-text-muted">PCs and people with a problem right now{openAlerts !== null ? ` · ${openAlerts} alert${openAlerts === 1 ? '' : 's'} open in the last 7 days` : ''}</p>
          {alertRows.length === 0 && <p className="py-lg font-body text-body-md text-light-text-muted">No alerts. Everything is reporting normally.</p>}
          <ul className="divide-y divide-light-border">
            {alertRows.slice(0, 5).map((a) => (
              <li key={a.key} className="py-md flex items-start gap-md">
                <span className={`mt-[6px] w-[8px] h-[8px] rounded-full shrink-0 ${a.dot === 'muted' ? 'bg-light-text-muted/50' : FILL[a.dot]}`} aria-hidden="true" />
                <div className="flex-1 min-w-0">
                  <p className="font-label text-label-lg text-light-text">{a.title}</p>
                  <p className="font-body text-body-sm text-light-text-muted">{a.sub}</p>
                </div>
                {a.action === 'ack' ? <AlertAckButton alertId={a.alertId} look="link" label={`${a.title} (${a.sub})`} />
                  : <Link href={a.href} className="font-label text-label-md text-light-primary hover:underline shrink-0">{a.action}</Link>}
              </li>
            ))}
          </ul>
          {(alertRows.length > 5 || openAlerts) ? (
            <Link href="/alerts" className="mt-sm font-label text-label-md text-light-primary hover:underline">
              {alertRows.length > 5 ? `Show all ${alertRows.length} · ` : ''}Alerts page{openAlerts ? ` (${openAlerts} open in 7 days)` : ''} →
            </Link>
          ) : null}
        </Card>
      </div>

      {/* Departments + devices */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-lg items-start">
        <Card className="p-lg flex flex-col" aria-labelledby="dept-h">
          <div className="flex items-center justify-between gap-sm">
            <h2 id="dept-h" className="font-title text-[17px] font-semibold text-light-text">Departments</h2>
            <Link href={`/reports?${reportQs()}`} className="font-label text-label-md text-light-primary hover:underline">Report →</Link>
          </div>
          <div className="mt-base grid grid-cols-[1fr_auto] sm:grid-cols-[minmax(140px,1fr)_minmax(160px,1.3fr)_72px] gap-md px-lg pb-sm border-b border-light-border font-body text-body-sm text-light-text-muted">
            <span>Department</span><span className="hidden sm:block">Status now</span><span className="text-right">Productivity</span>
          </div>
          {o.departments.length === 0 && <p className="py-lg font-body text-body-md text-light-text-muted">No monitored employees yet.</p>}
          <div className="divide-y divide-light-border">
            {o.departments.map((d, i) => (
              <details key={d.id} open={i === 0} className="group">
                <summary className="list-none [&::-webkit-details-marker]:hidden cursor-pointer grid grid-cols-[1fr_auto] sm:grid-cols-[minmax(140px,1fr)_minmax(160px,1.3fr)_72px] items-center gap-md py-md">
                  <span className="flex items-center gap-sm min-w-0">
                    <ChevronRight className="w-base h-base text-light-text-muted shrink-0 transition-transform group-open:rotate-90" aria-hidden="true" />
                    <span className="min-w-0 flex flex-col">
                      <span className={`font-label text-label-lg truncate ${d.id === 'none' ? 'text-status-idle-text' : 'text-light-text'}`}>{d.name}</span>
                      <span className="font-body text-body-sm text-light-text-muted">{d.online} of {d.total} online</span>
                    </span>
                  </span>
                  <span className="hidden sm:block"><StackBar counts={d} numbers height="h-[18px]" /></span>
                  <span className={`text-right font-label text-label-lg tabular-nums ${prodClass(d.productivity)}`}>{pct(d.productivity)}</span>
                </summary>
                <div className="mb-md rounded-md bg-light-surface-muted/70 p-base flex flex-col gap-base">
                  <dl className="grid grid-cols-4 gap-sm">
                    {['working', 'idle', 'break', 'offline'].map((g) => (
                      <div key={g}>
                        <dt className="flex items-center gap-xs font-body text-body-sm text-light-text-muted"><Dot group={g} />{LABEL[g]}</dt>
                        <dd className="font-label text-[17px] text-light-text tabular-nums">{d[g]}</dd>
                      </div>
                    ))}
                  </dl>
                  <dl className="grid grid-cols-2 sm:grid-cols-4 gap-sm pt-base border-t border-light-border">
                    {[['Time at work', d.workingSeconds], ['Idle time', d.idleSeconds], ['Break', d.breakSeconds], ['Avg per person', d.avgWorkingSeconds]].map(([l, v]) => (
                      <div key={l}><dt className="font-body text-body-sm text-light-text-muted">{l}</dt><dd className="font-label text-[17px] text-light-text tabular-nums">{dur(v)}</dd></div>
                    ))}
                  </dl>
                  <Link href={`/reports?${reportQs({ department: d.id })}`} className="font-label text-label-md text-light-primary hover:underline">View {d.name} in Reports →</Link>
                </div>
              </details>
            ))}
          </div>
        </Card>

        <Card className="p-lg flex flex-col" aria-labelledby="dev-h">
          <h2 id="dev-h" className="font-title text-[17px] font-semibold text-light-text">Devices</h2>
          <div className="mt-sm flex items-baseline justify-between gap-sm">
            <p className="flex items-baseline gap-sm">
              <span className="font-display text-[32px] leading-[40px] font-bold text-light-text tabular-nums">{o.devices.online}</span>
              <span className="font-body text-[15px] text-light-text-muted">of {o.devices.total} PC{o.devices.total === 1 ? '' : 's'} online</span>
            </p>
            <span className="font-body text-body-md text-light-text-muted tabular-nums">{o.devices.total - o.devices.online} offline</span>
          </div>
          <div className="mt-base flex justify-between px-lg pb-sm border-b border-light-border font-body text-body-sm text-light-text-muted">
            <span>Device · assigned to</span><span>Status</span>
          </div>
          {pcs.length === 0 && <p className="py-lg font-body text-body-md text-light-text-muted">No PCs yet.</p>}
          <div className="divide-y divide-light-border">
            {pcs.map((d) => {
              const row = (
                <>
                  <span className="inline-flex items-center justify-center w-[40px] h-[40px] rounded-md bg-light-surface-muted border border-light-border shrink-0">
                    <Monitor className="w-base h-base text-light-text-muted" aria-hidden="true" />
                  </span>
                  <span className="flex-1 min-w-0 flex flex-col gap-[2px]">
                    <span className="flex items-center gap-sm min-w-0">
                      <span className="font-label text-label-lg text-light-text truncate">{d.pcName}</span>
                      {d.issues > 0 && (
                        <span title={d.issuesTitle} className="inline-flex items-center gap-[3px] px-xs rounded bg-status-offline-bg text-status-offline-text font-label text-[11px] leading-[18px] whitespace-nowrap">
                          <AlertTriangle className="w-[11px] h-[11px]" aria-hidden="true" />{d.issues} issue{d.issues === 1 ? '' : 's'}
                        </span>
                      )}
                    </span>
                    {d.employeeName ? (
                      <span className="flex items-center gap-xs font-body text-body-md text-light-text-muted"><Avatar name={d.employeeName} initials={initials(d.employeeName)} size="sm" />{d.employeeName}</span>
                    ) : (
                      <span className="flex items-center gap-xs font-body text-body-md text-light-text-muted"><span className="w-[20px] h-[20px] rounded-full border border-dashed border-light-text-muted/50" aria-hidden="true" />Not assigned</span>
                    )}
                  </span>
                  <StatusPill group={d.group} />
                </>
              );
              if (!d.detail) {
                return (
                  <Link key={d.id} href={`/devices/${d.id}`} className="flex items-center gap-md py-md hover:bg-light-surface-muted/60 rounded-md">
                    {row}<ChevronRight className="w-base h-base text-light-text-muted shrink-0" aria-hidden="true" />
                  </Link>
                );
              }
              const open = !openedOne; openedOne = true;
              return (
                <details key={d.id} open={open} className="group">
                  <summary className="list-none [&::-webkit-details-marker]:hidden cursor-pointer flex items-center gap-md py-md">
                    {row}<ChevronDown className="w-base h-base text-light-text-muted shrink-0 transition-transform group-open:rotate-180" aria-hidden="true" />
                  </summary>
                  <div className="mb-md rounded-md bg-light-surface-muted/70 p-base flex flex-col gap-sm">
                    <p className="flex items-center gap-sm font-label text-label-lg text-status-offline-text"><AlertTriangle className="w-base h-base" aria-hidden="true" />{d.detail.title}</p>
                    <p className="font-body text-body-md text-light-text">{d.detail.body}</p>
                    <div className="mt-xs flex flex-wrap gap-sm">
                      <AlertAckButton alertId={d.alertId} look="dark" label={`${d.detail.title} (${d.pcName})`} />
                      <Link href={`/devices/${d.id}`} className="px-md py-sm rounded-md bg-light-surface border border-light-border font-label text-label-md text-light-text hover:bg-light-surface-muted">Open device</Link>
                    </div>
                  </div>
                </details>
              );
            })}
          </div>
          <div className="mt-sm flex flex-wrap items-center justify-between gap-sm pt-sm">
            <span className="font-body text-body-sm text-light-text-muted">{`Showing ${pcs.length} of ${o.devices.total} · problems first`}</span>
            <Link href="/devices" className="font-label text-label-md text-light-primary hover:underline">View all devices →</Link>
          </div>
        </Card>
      </div>
    </main>
  );
}

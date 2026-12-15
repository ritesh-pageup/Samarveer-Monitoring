import Link from 'next/link';
import { dur, fmtDate, fmtDayTime, fmtTime, relTime } from '@/lib/format';
import SafeImg from '@/components/SafeImg';
import { Card } from '../_dashboard/ui';
import { DayTimeline, RequestScreenshotButton } from '../people/[id]/parts';

// Day view shared by People -> employee and Devices -> PC (Overview tab): Work summary, Timeline, Activity periods and
// Latest screenshot. Server components; DayTimeline / RequestScreenshotButton are the client parts.

export const STATE_LABEL = { active: 'Active', idle: 'Idle', locked: 'Locked', logged_out: 'Logged out', sleep: 'Asleep', offline: 'No data', unassigned: 'Unassigned PC' };
export const STATE_DOT = { active: 'bg-fill-working', idle: 'bg-fill-idle', locked: 'bg-[#475467]', logged_out: 'bg-[#D0D5DD]', sleep: 'bg-[#C4B5FD]', unassigned: 'bg-[#A7F3D0]' };
const pct = (v) => (v === null || v === undefined ? '—' : `${v.toFixed(1)}%`);
const istDayOf = (d) => new Date(new Date(d).getTime() + 19800000).toISOString().slice(0, 10);

/**
 * Blocks (minutes after IST midnight), work-hours window, legend and list rows for one day.
 * periods: [{ state, start: Date, end: Date }]; totals: { active, idle, locked, loggedOut, sleep, unassigned? }
 */
export function buildDay({ periods, totals: t, status, isToday, now, dayStartMs }) {
  const minOf = (d) => (new Date(d).getTime() - dayStartMs) / 60000;
  const blocks = periods.map((p) => {
    const sec = (p.end - p.start) / 1000;
    const open = isToday && Math.abs(new Date(p.end).getTime() - now) < 90000 && p.state === status.state;
    return {
      state: p.state, startMin: minOf(p.start), endMin: minOf(p.end), open, sec,
      label: `${STATE_LABEL[p.state] ?? p.state}  ${fmtTime(p.start)} – ${open ? 'now' : fmtTime(p.end)}  ${dur(sec)}`,
    };
  });
  const workBlocks = blocks.filter((b) => b.state === 'active' || b.state === 'idle');
  const lo = Math.min(8 * 60, workBlocks.length ? Math.floor(workBlocks[0].startMin / 60) * 60 : 8 * 60);
  const hi = Math.max(20 * 60, workBlocks.length ? Math.ceil(workBlocks.at(-1).endMin / 60) * 60 : 20 * 60);
  const covered = blocks.reduce((s, b) => s + b.sec, 0);
  const elapsed = isToday ? (now - dayStartMs) / 1000 : 86400;
  const legend = [
    ['active', t.active], ['idle', t.idle], ['locked', t.locked], ['sleep', t.sleep], ['logged_out', t.loggedOut],
    ['offline', Math.max(0, elapsed - covered)],
    ...(t.unassigned !== undefined ? [['unassigned', t.unassigned]] : []),
  ];
  // Bar length: relative to the longest stretch while awake (a night asleep would flatten everything else).
  const maxSec = Math.max(30 * 60, ...blocks.filter((b) => b.state !== 'sleep').map((b) => b.sec));
  const listed = [...blocks].reverse().filter((b) => b.sec >= 60 || b.open); // under a minute: timeline only
  const first = workBlocks[0]?.startMin; const last = workBlocks.at(-1)?.endMin;
  const breaks = first === undefined ? 0 : blocks.filter((b) => (b.state === 'locked' || b.state === 'logged_out') && b.startMin > first && b.startMin < last).length;
  return { blocks, lo, hi, legend, maxSec, listed, breaks, minOf };
}

export function WorkSummary({ totals: t, target, isToday, day, lastActiveIsNow, sessionsText }) {
  const work = t.active + t.idle;
  const prod = t.productivity;
  const tone = prod === null ? 'text-light-text-muted' : prod < 50 ? 'text-light-danger' : prod < target ? 'text-status-idle-text' : 'text-status-working-text';
  const bar = prod === null ? 'bg-fill-track' : prod < 50 ? 'bg-fill-offline' : prod < target ? 'bg-fill-idle' : 'bg-fill-working';
  return (
    <Card className="p-lg flex flex-col gap-base">
      <div className="flex flex-wrap items-center justify-between gap-sm">
        <h2 className="font-title text-[17px] font-semibold text-light-text">Work summary</h2>
        <span className="font-body text-body-sm text-light-text-muted">
          {isToday ? 'Today' : fmtDate(`${day}T12:00:00Z`)}{t.firstActive ? ` · ${fmtTime(t.firstActive)} to ${lastActiveIsNow ? 'now' : fmtTime(t.lastActive)}` : ' · no time at work'}
        </span>
      </div>
      <div className="grid grid-cols-1 lg:grid-cols-[1fr_1.6fr_1fr] gap-lg lg:divide-x divide-light-border">
        <div>
          <p className="font-body text-body-sm text-light-text-muted">Productivity</p>
          <p className={`mt-sm font-display text-[36px] leading-[44px] font-bold tabular-nums ${tone}`}>{pct(prod)}</p>
          <div className="mt-sm relative h-[6px] max-w-[220px] rounded-full bg-fill-track" aria-hidden="true">
            <span className={`absolute inset-y-0 left-0 rounded-full ${bar}`} style={{ width: `${Math.min(100, prod ?? 0)}%` }} />
            <span className="absolute -inset-y-[3px] w-[2px] bg-light-text" style={{ left: `${target}%` }} />
          </div>
          <p className={`mt-xs font-body text-body-sm ${tone}`}>
            {prod === null ? `Target ${target}%` : prod >= target ? `Above the ${target}% target` : `Below the ${target}% target`}
          </p>
        </div>
        <div className="lg:pl-lg">
          <p className="font-body text-body-sm text-light-text-muted">Time at work</p>
          <p className="mt-sm font-display text-[36px] leading-[44px] font-bold text-light-text tabular-nums">{work ? dur(work) : '—'}</p>
          <div className="mt-sm flex gap-[3px] h-[10px] max-w-[420px]" aria-hidden="true">
            {work ? (<>
              <span className="bg-fill-working rounded-l-full" style={{ flexGrow: t.active, flexBasis: 0 }} />
              <span className="bg-fill-idle rounded-r-full" style={{ flexGrow: t.idle, flexBasis: 0 }} />
            </>) : <span className="flex-1 rounded-full bg-fill-track" />}
          </div>
          <dl className="mt-md grid grid-cols-3 gap-sm max-w-[420px]">
            {[['Active', t.active, 'bg-fill-working', work ? `${Math.round((t.active * 100) / work)}%` : '—', 'text-light-text-muted'],
              ['Idle', t.idle, 'bg-fill-idle', work ? `${Math.round((t.idle * 100) / work)}%` : '—', t.idle > t.active ? 'text-status-idle-text' : 'text-light-text-muted'],
              ['Break', t.break, 'bg-fill-break', '', 'text-light-text-muted']].map(([l, v, c, share, shareCls]) => (
              <div key={l}>
                <dt className="flex items-center gap-xs font-body text-body-sm text-light-text-muted"><span className={`w-[8px] h-[8px] rounded-full ${c}`} aria-hidden="true" />{l}</dt>
                <dd className="font-label text-label-lg text-light-text tabular-nums">{dur(v)} <span className={`font-body text-body-sm ${shareCls}`}>{share}</span></dd>
              </div>
            ))}
          </dl>
        </div>
        <dl className="lg:pl-lg flex flex-col gap-sm font-body text-body-md">
          <div className="flex justify-between gap-sm"><dt className="text-light-text-muted">First in</dt><dd className="font-label text-light-text tabular-nums">{t.firstActive ? fmtTime(t.firstActive) : '—'}</dd></div>
          <div className="flex justify-between gap-sm"><dt className="text-light-text-muted">Last active</dt><dd className="font-label text-light-text tabular-nums">{t.lastActive ? (lastActiveIsNow ? 'Now' : fmtTime(t.lastActive)) : '—'}</dd></div>
          <div className="flex justify-between gap-sm"><dt className="text-light-text-muted">Sessions</dt><dd className="font-label text-light-text text-right">{sessionsText}</dd></div>
        </dl>
      </div>
    </Card>
  );
}

export function TimelineCard({ view, isToday, now }) {
  return (
    <Card className="p-lg flex flex-col gap-base">
      <div>
        <h2 className="font-title text-[17px] font-semibold text-light-text">Timeline</h2>
        <p className="font-body text-body-sm text-light-text-muted">Hover a block to see its exact time · IST</p>
      </div>
      {view.blocks.length ? (
        <DayTimeline blocks={view.blocks.map(({ state, startMin, endMin, label }) => ({ state, startMin, endMin, label }))}
          nowMin={isToday ? view.minOf(now) : null} nowLabel={`Now ${fmtTime(now)}`} workRange={[view.lo, view.hi]} />
      ) : <p className="py-lg font-body text-body-md text-light-text-muted">No activity recorded on this day.</p>}
      <dl className="grid grid-cols-2 md:grid-cols-4 gap-x-lg gap-y-sm pt-base border-t border-light-border">
        {view.legend.map(([s, sec]) => (
          <div key={s} className="flex items-center gap-sm">
            <dt className="flex items-center gap-sm font-body text-body-md text-light-text-muted">
              <span className={`w-[12px] h-[12px] rounded-sm ${STATE_DOT[s] ?? 'border border-light-border bg-light-surface'}`} aria-hidden="true" />{STATE_LABEL[s]}
            </dt>
            <dd className={`font-label text-label-md tabular-nums ${sec ? 'text-light-text' : 'text-light-text-muted'}`}>{sec ? dur(sec) : '0m'}</dd>
          </div>
        ))}
      </dl>
    </Card>
  );
}

/** footer: { firstSession: { started_at, machine_name? }, onText, eventsHref, eventsTotal } */
export function ActivityPeriods({ view, day, dayStartMs, idleLimitMinutes, footer }) {
  const { listed, maxSec, breaks } = view;
  const s = footer.firstSession;
  return (
    <Card className="p-lg flex flex-col">
      <h2 className="font-title text-[17px] font-semibold text-light-text">Activity periods</h2>
      <p className="font-body text-body-sm text-light-text-muted">Each row is one stretch of time, start to end</p>
      {view.blocks.length === 0 ? <p className="py-lg font-body text-body-md text-light-text-muted">No activity recorded on this day.</p> : (
        <div className="mt-base overflow-x-auto">
          <table className="w-full border-collapse min-w-[480px]">
            <thead><tr className="border-b border-light-border">
              {['Time', 'Status', 'Length', 'Duration'].map((h, i) => <th key={h} scope="col" className={`px-md py-sm font-body text-body-sm text-light-text-muted font-normal ${i === 3 ? 'text-right' : 'text-left'}`}>{h}</th>)}
            </tr></thead>
            <tbody className="divide-y divide-light-border">
              {listed.slice(0, 60).map((b, i) => {
                const over = b.state === 'idle' && b.sec >= idleLimitMinutes * 60;
                return (
                  <tr key={i} className={b.open && over ? 'bg-[#FFF8E6]' : ''}>
                    <td className="px-md py-md font-label text-label-md text-light-text tabular-nums whitespace-nowrap">{fmtTime(new Date(dayStartMs + b.startMin * 60000))} – {b.open ? 'now' : fmtTime(new Date(dayStartMs + b.endMin * 60000))}</td>
                    <td className="px-md py-md"><span className="inline-flex items-center gap-sm font-body text-body-md text-light-text whitespace-nowrap"><span className={`w-[8px] h-[8px] rounded-full ${STATE_DOT[b.state]}`} aria-hidden="true" />{STATE_LABEL[b.state]}</span></td>
                    <td className="px-md py-md w-[45%]">
                      <span className="flex items-center gap-sm">
                        <span className={`h-[8px] rounded-full ${STATE_DOT[b.state]}`} style={{ width: `${Math.min(100, Math.max(3, (b.sec * 100) / maxSec))}%` }} aria-hidden="true" />
                        {over && <span className="px-sm rounded bg-[#FEF3C7] text-status-idle-text font-label text-[11px] leading-[18px] whitespace-nowrap">over {idleLimitMinutes}m</span>}
                      </span>
                    </td>
                    <td className="px-md py-md text-right font-label text-label-md text-light-text tabular-nums whitespace-nowrap">{dur(b.sec)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <div className="mt-sm pt-md border-t border-light-border flex flex-wrap items-center justify-between gap-sm">
        <span className="font-body text-body-sm text-light-text-muted">
          {s ? `Session started ${istDayOf(s.started_at) === day ? fmtTime(s.started_at) : fmtDayTime(s.started_at)}${s.machine_name ? ` on ${s.machine_name}` : ''} · ${breaks ? `${breaks} break${breaks === 1 ? '' : 's'}` : 'no breaks'}` : 'No session on this day'}
          {listed.length > 60 ? ` · showing the latest 60 of ${listed.length}` : ''}
        </span>
        {footer.eventsHref && <Link href={footer.eventsHref} className="font-label text-label-md text-light-primary hover:underline">View raw events ({footer.eventsTotal}) →</Link>}
      </div>
    </Card>
  );
}

/** shot: { captured_at } | null, src, count (24 h), allHref, requestDeviceId, canRequest, everyMin, now */
export function LatestShotCard({ shot, src, count, allHref, requestDeviceId, canRequest, everyMin, now }) {
  return (
    <Card className="p-lg flex flex-col gap-md">
      <div className="flex items-center justify-between gap-sm">
        <h2 className="font-title text-[17px] font-semibold text-light-text">Latest screenshot</h2>
        {count > 0 && <Link href={allHref} className="font-label text-label-md text-light-primary hover:underline">View all {count} →</Link>}
      </div>
      <div className="relative aspect-video rounded-md overflow-hidden bg-light-surface-muted border border-light-border">
        {shot ? (
          <>
            <SafeImg src={src} alt={`Screenshot at ${fmtTime(shot.captured_at)}`} className="w-full h-full object-cover object-top"
              fallback={<div className="w-full h-full flex items-center justify-center font-body text-body-sm text-light-text-muted">Image unavailable</div>} />
            <span className="absolute left-sm bottom-sm px-sm py-[2px] rounded bg-black/75 text-white font-label text-label-sm">{fmtTime(shot.captured_at)} · {relTime(shot.captured_at, now)}</span>
          </>
        ) : <div className="w-full h-full flex items-center justify-center p-base text-center font-body text-body-sm text-light-text-muted">No screenshots in the last 24 hours.</div>}
      </div>
      <div className="flex items-center justify-between gap-sm">
        <span className="font-body text-body-sm text-light-text-muted">One every ~{everyMin} min · kept 24 h</span>
        {requestDeviceId && <RequestScreenshotButton deviceId={requestDeviceId} disabled={!canRequest} className="font-label text-label-md text-light-primary hover:underline">Request new</RequestScreenshotButton>}
      </div>
    </Card>
  );
}

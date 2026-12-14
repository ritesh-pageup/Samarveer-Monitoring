'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle, Calendar, Camera, Check, ChevronLeft, ChevronRight, Clock, Copy, Grid2X2, Grid3X3, Monitor, MoreVertical, X,
} from 'lucide-react';
import { LiveBadge, StatusBadge } from '@/components/StatusBadge';
import { useDeviceActions } from '@/components/DeviceActions';
import AlertAckButton from '@/components/AlertAckButton';
import AuditTable from '@/components/AuditTable';
import SafeImg from '@/components/SafeImg';

// Device detail (design: UI-example/src/components/DeviceDetailView.tsx) with real data. Tabs, day, screenshot window
// and paging live in the URL (bookmarkable, back button works); the server loads only the open tab's data.

const card = 'bg-light-surface border border-light-border rounded-md';
const th = 'px-base py-sm font-label text-label-sm text-light-text-muted';
const btn2 = 'inline-flex items-center justify-center gap-sm px-base py-sm rounded bg-light-surface border border-light-border text-light-text font-label text-label-lg transition-colors duration-150 hover:bg-light-surface-muted';
// Events rows: shutdown (red) and session start / sign-in / power-on (green), with a coloured left edge.
const rowHighlight = {
  off: 'bg-status-offline-bg shadow-[inset_3px_0_0_var(--color-status-offline-text)]',
  on: 'bg-status-working-bg shadow-[inset_3px_0_0_var(--color-status-working-text)]',
};
const toneText = { working: 'text-status-working-text', idle: 'text-status-idle-text', break: 'text-status-break-text', asleep: 'text-status-asleep-text' };
const segColor = {
  active: 'bg-status-working-text', idle: 'bg-status-idle-text', locked: 'bg-status-break-text', logged_out: 'bg-status-break-bg',
  sleep: 'bg-status-asleep-text', none: 'bg-light-surface-muted', future: 'bg-light-surface-muted',
};

function Header({ device, alerts, actions }) {
  const [copied, setCopied] = useState(false);
  const [menu, setMenu] = useState(false);
  const canWatch = device.employeeId && device.status !== 'Offline' && !device.disabled;
  const shortGuid = `${device.deviceGuid.slice(0, 4)}…${device.deviceGuid.slice(-4)}`;
  useEffect(() => {
    const close = (e) => { if (!e.target.closest?.('[data-menu]')) setMenu(false); }; // see devices-view.js
    document.addEventListener('click', close);
    return () => document.removeEventListener('click', close);
  }, []);
  return (
    <section aria-label="Device summary" className={`${card} p-base md:p-xl flex flex-col gap-base`}>
      <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-base">
        <div className="flex flex-col sm:flex-row items-start gap-base">
          <Link href={`/devices/${device.id}?tab=screenshots`} title="Open Screenshots"
            className="relative w-40 aspect-[16/10] rounded-md overflow-hidden border border-light-border bg-light-surface-muted shrink-0 group">
            <SafeImg src={device.screenshotSrc} alt={`Latest screenshot of ${device.pcName}`}
              className="w-full h-full object-cover object-top transition-transform duration-150 group-hover:scale-[1.03]"
              fallback={(
                <span className="w-full h-full flex flex-col items-center justify-center gap-xs text-light-text-muted">
                  <Monitor className="w-lg h-lg" aria-hidden="true" /><span className="font-body text-body-sm">No preview</span>
                </span>
              )} />
            {device.screenshotSrc && <span className="absolute bottom-xs left-xs px-xs py-0.5 rounded bg-dark-bg/80 text-dark-text font-body text-body-sm tabular-nums">{device.screenshotTime}</span>}
          </Link>
          <div className="flex flex-col gap-sm">
            <div className="flex flex-wrap items-center gap-sm">
              <h1 className="font-display text-display-lg-mobile md:text-display-lg text-light-text">{device.pcName}</h1>
              <StatusBadge status={device.status} />
              {device.isLive && <LiveBadge />}
            </div>
            {device.location && <p className="font-body text-body-md text-light-text-muted">{device.location}</p>}
            {device.employeeName ? (
              <div className="flex items-center gap-sm">
                <span className="inline-flex items-center justify-center w-xl h-xl rounded-full bg-light-primary-soft text-light-on-primary-soft font-label text-label-sm shrink-0">{device.employeeInitials}</span>
                <div className="flex flex-wrap items-center gap-xs font-body text-body-md">
                  <span className="font-label text-label-md text-light-text">{device.employeeName}</span>
                  <span className="text-light-text-muted">·</span>
                  <span className="text-light-text-muted">{[device.employeeNo, device.department, device.branch].filter(Boolean).join(' · ')}</span>
                </div>
              </div>
            ) : (
              <div className="flex flex-wrap items-center gap-sm">
                <span className="font-body text-body-md text-light-text-muted">No employee assigned: screenshots and live view start once one is assigned.</span>
                {!device.disabled && <button type="button" onClick={() => actions.edit(device)} className="px-md py-xs rounded bg-light-primary text-light-on-primary font-label text-label-sm hover:opacity-90">Assign</button>}
              </div>
            )}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-sm shrink-0 relative">
          {canWatch && (
            <Link href={`/devices/${device.id}/live`} className="inline-flex items-center justify-center gap-sm px-base py-sm rounded bg-light-primary text-light-on-primary font-label text-label-lg hover:opacity-90">
              <Monitor className="w-base h-base" aria-hidden="true" /><span>Live view</span>
            </Link>
          )}
          {canWatch && <button type="button" onClick={() => actions.requestScreenshot(device)} className={btn2}>Request screenshot</button>}
          {!device.disabled && <button type="button" onClick={() => actions.edit(device)} className={btn2}>{device.employeeId ? 'Edit' : 'Assign employee'}</button>}
          <div className="relative">
            <button type="button" data-menu onClick={(e) => { e.stopPropagation(); setMenu((p) => !p); }} aria-label="More device actions" aria-expanded={menu}
              className="inline-flex items-center justify-center p-sm rounded bg-light-surface border border-light-border text-light-text-muted hover:bg-light-surface-muted hover:text-light-text">
              <MoreVertical className="w-base h-base" aria-hidden="true" />
            </button>
            {menu && (
              <div data-menu role="menu" onClick={(e) => e.stopPropagation()} className="absolute right-0 mt-xs w-48 bg-light-surface border border-light-border rounded-md shadow-[0_12px_32px_rgba(16,24,40,0.18)] py-xs z-30">
                <button type="button" role="menuitem" onClick={() => { setMenu(false); actions.toggleDisable(device); }} className="w-full text-left px-md py-sm font-body text-body-md text-light-text hover:bg-light-surface-muted">{device.disabled ? 'Enable device' : 'Disable device'}</button>
                <button type="button" role="menuitem" onClick={() => { setMenu(false); actions.uninstallCode(device); }} className="w-full text-left px-md py-sm font-body text-body-md text-light-text hover:bg-light-surface-muted">Uninstall code</button>
                <div className="my-xs border-t border-light-border" />
                <button type="button" role="menuitem" onClick={() => { setMenu(false); actions.archive(device); }} className="w-full text-left px-md py-sm font-body text-body-md text-light-danger hover:bg-light-surface-muted">Archive device</button>
              </div>
            )}
          </div>
        </div>
      </div>

      <dl className="pt-base border-t border-light-border grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-base">
        {[['OS', device.os], ['Windows user', device.windowsUser], ['Agent', device.agentVersion], ['Last seen', device.lastSeen], ['Registered', device.registered]].map(([k, v]) => (
          <div key={k}><dt className="font-body text-body-sm text-light-text-muted">{k}</dt><dd className="font-label text-label-sm text-light-text truncate tabular-nums" title={v}>{v}</dd></div>
        ))}
        <div>
          <dt className="font-body text-body-sm text-light-text-muted">Device ID</dt>
          <dd className="flex items-center gap-xs font-mono text-mono-sm text-light-text">
            <span title={device.deviceGuid}>{shortGuid}</span>
            <button type="button" aria-label="Copy device ID" className="text-light-text-muted hover:text-light-text"
              onClick={() => { navigator.clipboard?.writeText(device.deviceGuid).catch(() => {}); setCopied(true); setTimeout(() => setCopied(false), 1800); }}>
              {copied ? <Check className="w-md h-md text-status-working-text" aria-hidden="true" /> : <Copy className="w-md h-md" aria-hidden="true" />}
            </button>
          </dd>
        </div>
        <div>
          <dt className="font-body text-body-sm text-light-text-muted">Tags</dt>
          <dd className="flex flex-wrap items-center gap-xs pt-xs">
            {device.tags.length ? device.tags.map((t) => <span key={t} className="px-sm py-0.5 rounded-full bg-light-surface-muted font-body text-body-sm text-light-text-muted">{t}</span>)
              : <span className="font-body text-body-sm text-light-text-muted">—</span>}
          </dd>
        </div>
      </dl>

      {alerts.map((a) => (
        <div key={a.id} role="alert" className="rounded-md bg-status-offline-bg px-base py-md flex flex-col sm:flex-row sm:items-center justify-between gap-sm">
          <div className="flex items-center gap-sm text-status-offline-text">
            <AlertTriangle className="w-base h-base shrink-0" aria-hidden="true" />
            <p className="font-body text-body-md">{a.message} <span className="tabular-nums">(raised {a.time} IST)</span></p>
          </div>
          <AlertAckButton alertId={a.id} className="self-start sm:self-auto" />
        </div>
      ))}
    </section>
  );
}

function Tabs({ id, tab, counts }) {
  const items = [['activity', 'Activity'], ['screenshots', 'Screenshots', counts.screenshots], ['audit', 'Audit']];
  return (
    <div className="border-b border-light-border bg-light-bg sticky top-14 z-20">
      <div role="tablist" aria-label="Device sections" className="flex items-center gap-xl overflow-x-auto">
        {items.map(([key, label, count]) => {
          const on = tab === key;
          return (
            <Link key={key} href={`/devices/${id}?tab=${key}`} role="tab" aria-selected={on} scroll={false}
              className={`inline-flex items-center gap-sm py-md border-b-2 font-label text-label-lg whitespace-nowrap transition-colors duration-150 ${on ? 'border-light-primary text-light-primary' : 'border-transparent text-light-text-muted hover:text-light-text'}`}>
              <span>{label}</span>
              {count !== undefined && (
                <span className={`px-sm py-0.5 rounded-full font-label text-label-sm tabular-nums ${on ? 'bg-light-primary-soft text-light-on-primary-soft' : 'bg-light-surface-muted text-light-text-muted'}`}>{count}</span>
              )}
            </Link>
          );
        })}
      </div>
    </div>
  );
}

function ActivityTab({ id, data }) {
  const [hovered, setHovered] = useState('Hover the timeline for times');
  const base = `/devices/${id}?tab=activity`;
  const totalPages = Math.max(1, Math.ceil(data.eventsTotal / data.eventsPerPage));
  const st = data.stats;
  return (
    <section role="tabpanel" className="flex flex-col gap-base">
      <div className="flex flex-wrap items-center justify-between gap-base">
        <div className="flex items-center gap-sm">
          <div className="inline-flex items-center bg-light-surface border border-light-border rounded-md">
            <Link href={`${base}&day=${data.prevDay}`} scroll={false} aria-label="Previous day" className="px-sm py-sm text-light-text-muted hover:text-light-text hover:bg-light-surface-muted rounded-l-md">
              <ChevronLeft className="w-base h-base" aria-hidden="true" />
            </Link>
            <span className="px-md py-sm inline-flex items-center gap-sm font-label text-label-md text-light-text tabular-nums border-x border-light-border">
              <Calendar className="w-base h-base text-light-text-muted" aria-hidden="true" /><span>{data.dayLabel}</span>
            </span>
            {data.nextDay ? (
              <Link href={`${base}&day=${data.nextDay}`} scroll={false} aria-label="Next day" className="px-sm py-sm text-light-text-muted hover:text-light-text hover:bg-light-surface-muted rounded-r-md">
                <ChevronRight className="w-base h-base" aria-hidden="true" />
              </Link>
            ) : <span className="px-sm py-sm text-light-text-muted opacity-40 rounded-r-md"><ChevronRight className="w-base h-base" aria-hidden="true" /></span>}
          </div>
          {!data.isToday && <Link href={base} scroll={false} className="px-md py-sm rounded-md bg-light-surface border border-light-border font-label text-label-md text-light-text hover:bg-light-surface-muted">Today</Link>}
        </div>
        {data.isToday && <span className="font-body text-body-sm text-light-text-muted">Auto-refreshes every 30 s</span>}
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-sm items-stretch">
        {[['Working', st.working, 'text-status-working-text'], ['Idle', st.idle, 'text-status-idle-text'], ['On break', st.onBreak, 'text-status-break-text'],
          ['Asleep', st.asleep, 'text-light-text'], ['First active', st.firstActive, 'text-light-text'], ['Last active', st.lastActive, 'text-light-text'],
          ['Sessions', st.sessions, 'text-light-text'], ['Productivity', st.productivity, 'text-light-text']].map(([k, v, c]) => (
          <article key={k} className={`${card} p-md flex flex-col gap-xs h-full`}>
            <h3 className="font-label text-label-sm text-light-text-muted">{k}</h3>
            <p className={`font-title text-title-md ${c} tabular-nums`}>{v}</p>
          </article>
        ))}
      </div>

      <article className={`${card} p-base flex flex-col gap-md`}>
        <div className="flex items-center justify-between gap-sm">
          <h2 className="font-title text-title-md text-light-text">Timeline (IST)</h2>
          <span className="px-sm py-xs rounded bg-light-text text-light-surface font-body text-body-sm tabular-nums">{hovered}</span>
        </div>
        {data.timeline.length > 0 ? (
          <div className="flex flex-col gap-xs">
            <div className="w-full h-xl rounded bg-light-surface-muted overflow-hidden flex" role="img" aria-label="24-hour activity timeline">
              {data.timeline.map((seg, i) => (
                <div key={i} onMouseEnter={() => setHovered(seg.label)} title={seg.label} style={{ width: `${seg.widthPct}%` }}
                  className={`h-full ${segColor[seg.status] ?? 'bg-light-surface-muted'} ${seg.unassigned ? 'opacity-50' : ''} transition-opacity duration-150 hover:opacity-85 cursor-pointer`} />
              ))}
            </div>
            <div className="flex justify-between font-body text-body-sm text-light-text-muted tabular-nums">
              {['00', '03', '06', '09', '12', '15', '18', '21', '24'].map((h) => <span key={h}>{h}</span>)}
            </div>
          </div>
        ) : <p className="font-body text-body-sm text-light-text-muted py-base">No activity recorded on {data.dayLabel}.</p>}
        <div className="flex flex-wrap items-center gap-base pt-xs font-body text-body-sm text-light-text-muted">
          {[['bg-status-working-text', 'Working'], ['bg-status-idle-text', 'Idle'], ['bg-status-break-text', 'Locked'], ['bg-status-break-bg border border-light-border', 'Logged out'], ['bg-status-asleep-text', 'Asleep'], ['bg-light-surface-muted border border-light-border', 'No data']].map(([c, l]) => (
            <span key={l} className="inline-flex items-center gap-xs"><span className={`w-md h-md rounded-sm ${c}`} />{l}</span>
          ))}
          <span className="inline-flex items-center gap-xs"><span className="w-md h-md rounded-sm bg-status-working-text opacity-50" />Unassigned (faded)</span>
        </div>
      </article>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-base items-start">
        <article className={`${card} overflow-hidden`}>
          <div className="px-base py-md border-b border-light-border"><h2 className="font-title text-title-md text-light-text">Sessions</h2></div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead className="bg-light-surface-muted border-b border-light-border"><tr><th scope="col" className={th}>Window</th><th scope="col" className={th}>Duration</th><th scope="col" className={th}>End reason</th></tr></thead>
              <tbody className="divide-y divide-light-border tabular-nums">
                {data.sessions.length === 0 ? <tr><td colSpan={3} className="px-base py-lg text-center font-body text-body-sm text-light-text-muted">No sessions on this day.</td></tr>
                  : data.sessions.map((s, i) => (
                    <tr key={i}>
                      <td className="px-base py-md font-body text-body-md text-light-text">{s.window}</td>
                      <td className="px-base py-md font-body text-body-md text-light-text">{s.duration}</td>
                      <td className="px-base py-md font-body text-body-md text-light-text-muted">{s.endReason}</td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        </article>
        <article className={`lg:col-span-2 ${card} overflow-hidden`}>
          <div className="px-base py-md border-b border-light-border flex items-center justify-between">
            <h2 className="font-title text-title-md text-light-text">Events</h2>
            <span className="font-body text-body-sm text-light-text-muted tabular-nums">
              {data.eventsTotal === 0 ? '0 events' : `Showing ${(data.eventsPage - 1) * data.eventsPerPage + 1}–${Math.min(data.eventsPage * data.eventsPerPage, data.eventsTotal)} of ${data.eventsTotal}`}
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead className="bg-light-surface-muted border-b border-light-border"><tr><th scope="col" className={th}>Time</th><th scope="col" className={th}>Event</th><th scope="col" className={th}>Details</th><th scope="col" className={th}>Windows user</th></tr></thead>
              <tbody className="divide-y divide-light-border">
                {data.events.length === 0 ? <tr><td colSpan={4} className="px-base py-lg text-center font-body text-body-sm text-light-text-muted">No events recorded.</td></tr>
                  : data.events.map((ev) => (
                    <tr key={ev.id} className={rowHighlight[ev.highlight] ?? 'hover:bg-light-surface-muted'}>
                      <td className="px-base py-md font-body text-body-md text-light-text tabular-nums">{ev.time}</td>
                      <td className={`px-base py-md font-label text-label-md ${ev.highlight === 'off' ? 'text-status-offline-text font-semibold' : ev.highlight === 'on' ? 'text-status-working-text font-semibold' : toneText[ev.tone] ?? 'text-light-text'}`}>{ev.event}</td>
                      <td className="px-base py-md font-body text-body-md text-light-text-muted tabular-nums">{ev.details}</td>
                      <td className="px-base py-md font-body text-body-md text-light-text-muted">{ev.windowsUser}</td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
          {totalPages > 1 && (
            <div className="px-base py-sm border-t border-light-border flex items-center justify-end gap-xs tabular-nums">
              {Array.from({ length: totalPages }, (_, i) => i + 1).slice(Math.max(0, data.eventsPage - 4), data.eventsPage + 3).map((p) => (
                <Link key={p} href={`${base}&day=${data.day}&ep=${p}`} scroll={false} aria-current={p === data.eventsPage ? 'page' : undefined}
                  className={`px-sm py-xs rounded font-label text-label-sm ${p === data.eventsPage ? 'bg-light-primary text-light-on-primary' : 'text-light-text-muted hover:bg-light-surface-muted'}`}>{p}</Link>
              ))}
            </div>
          )}
        </article>
      </div>
    </section>
  );
}

function ScreenshotsTab({ device, data, actions }) {
  const router = useRouter();
  const [grid, setGrid] = useState('compact');
  const [lightbox, setLightbox] = useState(-1);
  const base = `/devices/${device.id}?tab=screenshots`;
  const groups = useMemo(() => {
    const g = new Map();
    data.items.forEach((s, i) => { if (!g.has(s.hourGroup)) g.set(s.hourGroup, []); g.get(s.hourGroup).push({ ...s, index: i }); });
    return [...g.entries()];
  }, [data.items]);
  useEffect(() => {
    if (lightbox < 0) return undefined;
    const onKey = (e) => {
      if (e.key === 'Escape') setLightbox(-1);
      if (e.key === 'ArrowRight') setLightbox((i) => Math.min(data.items.length - 1, i + 1));
      if (e.key === 'ArrowLeft') setLightbox((i) => Math.max(0, i - 1));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [lightbox, data.items.length]);
  const canRequest = device.employeeId && device.status !== 'Offline' && !device.disabled;
  const shot = data.items[lightbox];

  return (
    <section role="tabpanel" aria-label="Screenshots gallery" className="flex flex-col gap-base">
      <div className="flex flex-wrap items-center justify-between gap-base">
        <div className="flex flex-wrap items-center gap-sm">
          <div className="inline-flex rounded-md bg-light-surface border border-light-border p-0.5">
            {[['24h', 'Last 24 h'], ['6h', 'Last 6 h'], ['1h', 'Last hour']].map(([k, l]) => (
              <button key={k} type="button" onClick={() => router.push(`${base}&win=${k}`, { scroll: false })}
                className={`px-md py-xs rounded font-label text-label-sm transition-colors duration-150 ${data.window === k ? 'bg-light-primary-soft text-light-on-primary-soft' : 'text-light-text-muted hover:text-light-text'}`}>{l}</button>
            ))}
          </div>
          {canRequest && (
            <button type="button" onClick={() => actions.requestScreenshot(device)} className="inline-flex items-center gap-sm px-md py-sm rounded bg-light-surface border border-light-border font-label text-label-md text-light-text hover:bg-light-surface-muted">
              <Camera className="w-base h-base" aria-hidden="true" /><span>Request screenshot</span>
            </button>
          )}
        </div>
        <div className="flex items-center gap-sm">
          <span className="inline-flex items-center gap-xs px-md py-xs rounded-full bg-light-surface-muted font-body text-body-sm text-light-text-muted">
            <Clock className="w-md h-md" aria-hidden="true" /><span>Screenshots are kept for 24 hours</span>
          </span>
          <div className="inline-flex rounded-md bg-light-surface border border-light-border p-0.5" role="group" aria-label="Grid density">
            {[['compact', Grid3X3, 'Compact grid'], ['medium', Grid2X2, 'Medium grid']].map(([k, Icon, l]) => (
              <button key={k} type="button" onClick={() => setGrid(k)} aria-label={l}
                className={`p-xs rounded ${grid === k ? 'bg-light-primary-soft text-light-on-primary-soft' : 'text-light-text-muted hover:text-light-text'}`}><Icon className="w-base h-base" aria-hidden="true" /></button>
            ))}
          </div>
        </div>
      </div>

      {groups.length === 0 ? (
        <div className={`${card} p-3xl flex flex-col items-center text-center gap-sm`}>
          <Camera className="w-xl h-xl text-light-text-muted" aria-hidden="true" />
          {!device.employeeId ? (
            <>
              <p className="font-title text-title-md text-light-text">Screenshots start when an employee is assigned</p>
              {!device.disabled && <button type="button" onClick={() => actions.edit(device)} className="px-base py-sm rounded bg-light-primary text-light-on-primary font-label text-label-md hover:opacity-90">Assign</button>}
            </>
          ) : (
            <>
              <p className="font-title text-title-md text-light-text">No screenshots in this period</p>
              <p className="font-body text-body-sm text-light-text-muted">Nothing is captured while the PC is locked, signed out or asleep.</p>
            </>
          )}
        </div>
      ) : groups.map(([hour, shots]) => (
        <div key={hour} className="flex flex-col gap-sm">
          <h2 className="font-label text-label-md text-light-text-muted tabular-nums">{hour} · {shots.length} screenshot{shots.length === 1 ? '' : 's'}</h2>
          <div className={`grid gap-base ${grid === 'compact' ? 'grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6' : 'grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4'}`}>
            {shots.map((s) => (
              <button key={s.id} type="button" onClick={() => setLightbox(s.index)} className="text-left group flex flex-col gap-xs rounded-md">
                <div className="aspect-[16/10] rounded-md overflow-hidden border border-light-border bg-light-surface-muted w-full">
                  <SafeImg src={s.src} alt={`Screenshot of ${device.pcName} at ${s.time}`} loading="lazy"
                    className="w-full h-full object-cover object-top group-hover:scale-[1.03] transition-transform duration-150"
                    fallback={<span className="w-full h-full flex items-center justify-center font-body text-body-sm text-light-text-muted">No longer available</span>} />
                </div>
                <div className="flex items-center justify-between font-body text-body-sm text-light-text-muted tabular-nums w-full">
                  <span className="font-label text-label-sm text-light-text">{s.time}</span><span>{s.resolution}</span>
                </div>
              </button>
            ))}
          </div>
        </div>
      ))}

      {data.hasMore && (
        <div className="flex justify-center pt-sm">
          <button type="button" onClick={() => router.push(`${base}&win=${data.window}&n=${data.n + 60}`, { scroll: false })}
            className="px-xl py-sm rounded bg-light-surface border border-light-border font-label text-label-md text-light-text hover:bg-light-surface-muted">Load older</button>
        </div>
      )}

      {shot && (
        <div role="dialog" aria-modal="true" aria-label="Screenshot preview" onClick={() => setLightbox(-1)}
          className="fixed inset-0 z-50 bg-dark-bg/95 flex flex-col items-center justify-center p-xl gap-base">
          <button type="button" onClick={() => setLightbox(-1)} aria-label="Close" className="absolute top-base right-base inline-flex items-center justify-center w-2xl h-2xl rounded-full bg-dark-surface text-dark-text hover:bg-dark-surface-muted">
            <X className="w-lg h-lg" aria-hidden="true" />
          </button>
          {lightbox > 0 && (
            <button type="button" aria-label="Newer screenshot" onClick={(e) => { e.stopPropagation(); setLightbox((i) => i - 1); }}
              className="absolute left-base top-1/2 -translate-y-1/2 inline-flex items-center justify-center w-2xl h-2xl rounded-full bg-dark-surface text-dark-text hover:bg-dark-surface-muted"><ChevronLeft className="w-lg h-lg" aria-hidden="true" /></button>
          )}
          {lightbox < data.items.length - 1 && (
            <button type="button" aria-label="Older screenshot" onClick={(e) => { e.stopPropagation(); setLightbox((i) => i + 1); }}
              className="absolute right-base top-1/2 -translate-y-1/2 inline-flex items-center justify-center w-2xl h-2xl rounded-full bg-dark-surface text-dark-text hover:bg-dark-surface-muted"><ChevronRight className="w-lg h-lg" aria-hidden="true" /></button>
          )}
          <SafeImg src={shot.src} alt={`Screenshot of ${device.pcName} at ${shot.time}`} onClick={(e) => e.stopPropagation()}
            className="max-w-5xl w-full max-h-[80vh] object-contain rounded-md border border-dark-border"
            fallback={<p className="font-body text-body-md text-dark-text">This screenshot is no longer available.</p>} />
          <p className="font-body text-body-md text-dark-text tabular-nums" onClick={(e) => e.stopPropagation()}>
            {shot.fullTime} · {shot.employee} · {shot.resolution}
            {shot.src && <> · <a href={shot.src} target="_blank" rel="noreferrer" className="underline hover:opacity-80">Open original</a></>}
          </p>
        </div>
      )}
    </section>
  );
}

export default function DeviceDetailView({ device, tab, data, counts, alerts, employees }) {
  const router = useRouter();
  const { actions, modals } = useDeviceActions({ employees, afterArchive: () => router.push('/devices') });
  return (
    <main className="flex-1 w-full max-w-[1600px] mx-auto px-base md:px-xl py-xl flex flex-col gap-base">
      <nav aria-label="Breadcrumb" className="flex items-center gap-xs font-body text-body-sm text-light-text-muted">
        <Link href="/devices" className="hover:text-light-primary transition-colors duration-150">Devices</Link>
        <ChevronRight className="w-md h-md" aria-hidden="true" />
        <span className="font-label text-label-sm text-light-text">{device.pcName}</span>
      </nav>
      <Header device={device} alerts={alerts} actions={actions} />
      <Tabs id={device.id} tab={tab} counts={counts} />
      {tab === 'activity' && <ActivityTab id={device.id} data={data} />}
      {tab === 'screenshots' && <ScreenshotsTab device={device} data={data} actions={actions} />}
      {tab === 'audit' && (
        <section role="tabpanel" aria-label="Device audit log" className="flex flex-col gap-base">
          <AuditTable rows={data.rows} now={data.now} emptyText="No admin actions on this PC yet." />
        </section>
      )}
      {modals}
    </main>
  );
}

import Link from 'next/link';
import { Monitor, PlaySquare, ShieldCheck } from 'lucide-react';
import { activeLiveSessions, devicesList, liveSettings, liveUsageToday } from '@monitoring/core';
import { pool } from '@/lib/server';
import { fmtTime, initials } from '@/lib/format';
import AutoRefresh from '../auto-refresh';
import { Avatar, Card, StatusPill } from '../_dashboard/ui';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Live view · Samarveer Monitoring' };

// Live view: today's minutes against the daily limit, the live views running now and the PCs that can be watched.
// Several admins and screens may watch at once (each admin on up to 4 screens); viewers of one PC share its stream.
// (Past live views are in the Audit log, not listed here.)

export default async function LivePage() {
  const s = liveSettings();
  const [usedSec, running, pcs] = await Promise.all([liveUsageToday(pool), activeLiveSessions(pool), devicesList(pool)]);
  const viewersOf = new Map();
  for (const r of running) viewersOf.set(r.device_id, (viewersOf.get(r.device_id) ?? 0) + 1);
  const capMin = Math.round(s.dailyCapSeconds / 60);
  const usedMin = Math.round(usedSec / 60);
  const leftMin = Math.max(0, capMin - usedMin);
  const watchable = pcs.list.filter((d) => d.employeeId && d.online && !d.disabled).sort((a, b) => a.employeeName.localeCompare(b.employeeName));
  const notNow = pcs.list.filter((d) => d.employeeId && !d.disabled && !d.online).length;
  const SEG = 40;
  const filled = capMin ? Math.min(SEG, Math.round((usedMin * SEG) / capMin)) : SEG;

  return (
    <main className="flex-1 w-full max-w-[1600px] mx-auto px-base md:px-2xl py-xl flex flex-col gap-lg">
      <AutoRefresh seconds={20} />
      <div>
        <h1 className="font-display text-[30px] leading-[38px] font-bold tracking-[-0.5px] text-light-text">Live view</h1>
        <p className="font-body text-body-md text-light-text-muted">Watch a PC&apos;s screen in real time · the employee sees a red banner while you watch</p>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-[1.3fr_1fr] gap-lg items-start">
        <Card className="p-lg flex flex-col gap-base">
          <div className="flex items-center justify-between gap-sm">
            <h2 className="flex items-center gap-sm font-title text-[17px] font-semibold text-light-text"><PlaySquare className="w-[18px] h-[18px] text-light-primary" aria-hidden="true" />Today</h2>
            <span className={`px-sm py-[2px] rounded-full font-label text-label-sm ${s.liveEnabled ? 'bg-status-working-bg text-status-working-text' : 'bg-light-surface-muted text-light-text-muted'}`}>{s.liveEnabled ? 'Live view on' : 'Live view off'}</span>
          </div>
          <p className="flex items-baseline gap-sm">
            <span className="font-display text-[40px] leading-[44px] font-bold text-light-text tabular-nums">{usedMin}</span>
            <span className="font-body text-[15px] text-light-text-muted">of {capMin} min used · {leftMin} min left</span>
          </p>
          <span className="flex gap-[3px]" role="img" aria-label={`${usedMin} of ${capMin} minutes used`}>
            {Array.from({ length: SEG }, (_, i) => <span key={i} className={`flex-1 h-[16px] rounded-[2px] ${i < filled ? (usedMin >= capMin ? 'bg-light-danger' : 'bg-light-primary') : 'bg-[#E0E7FF]'}`} />)}
          </span>
          <p className="font-body text-body-sm text-light-text-muted">
            The limit is for all admins together and resets at midnight IST. A running view stops when it runs out. Standard quality {s.fps} fps, high quality {s.hqFps} fps. Change the limit in Settings.
          </p>
        </Card>
        <Card className="p-lg flex flex-col gap-base">
          <h2 className="font-title text-[17px] font-semibold text-light-text">Running now</h2>
          {running.length ? (
            <ul className="flex flex-col gap-sm">
              {running.map((r) => (
                <li key={r.id} className="rounded-md border border-[#FECACA] bg-[#FEF2F2] p-base flex flex-wrap items-center justify-between gap-md">
                  <span className="flex items-center gap-md min-w-0">
                    <span className="inline-flex items-center gap-xs px-sm py-[2px] rounded-full bg-status-live-bg text-status-live-text font-label text-label-sm"><span className="w-[6px] h-[6px] rounded-full bg-white animate-pulse" aria-hidden="true" />LIVE</span>
                    <span className="min-w-0"><span className="block font-label text-label-lg text-light-text truncate">{r.machine_name}{r.employee_name ? ` · ${r.employee_name}` : ''}</span>
                      <span className="block font-body text-body-sm text-light-text-muted">by {r.admin_name || r.admin_username} · since {fmtTime(r.media_started_at ?? r.requested_at)}</span></span>
                  </span>
                  <Link href={`/devices/${r.device_id}/live`} aria-label={`Watch ${r.machine_name} too`} className="px-base py-sm rounded-md bg-light-text text-light-surface font-label text-label-md hover:opacity-90">Watch too</Link>
                </li>
              ))}
            </ul>
          ) : <p className="font-body text-body-md text-light-text-muted">No live view is running.</p>}
          <p className="font-body text-body-sm text-light-text-muted">Several admins can watch at once, each on up to 4 screens. People watching the same PC share one stream from it.</p>
          <p className="flex items-start gap-sm font-body text-body-sm text-light-text-muted"><ShieldCheck className="w-base h-base shrink-0 text-status-working-text" aria-hidden="true" />
            Every live view is recorded in the audit log with who watched, which PC, and for how long.</p>
        </Card>
      </div>

      <Card className="flex flex-col">
        <div className="flex flex-wrap items-center justify-between gap-sm px-lg pt-lg pb-md">
          <div>
            <h2 className="font-title text-[17px] font-semibold text-light-text">Watch a PC</h2>
            <p className="font-body text-body-sm text-light-text-muted">{watchable.length} online with an employee assigned{notNow ? ` · ${notNow} offline` : ''}</p>
          </div>
        </div>
        {watchable.length === 0 ? <p className="px-lg pb-lg font-body text-body-md text-light-text-muted">No PC can be watched right now: a PC must be online and assigned to an employee.</p> : (
          <ul className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-base px-lg pb-lg">
            {watchable.map((d) => (
              <li key={d.id} className="rounded-lg border border-light-border p-base flex items-center gap-md">
                <Avatar name={d.employeeName} initials={initials(d.employeeName)} />
                <span className="flex-1 min-w-0 flex flex-col gap-xs">
                  <span className="block font-label text-label-lg text-light-text truncate">{d.employeeName}</span>
                  <span className="flex items-center gap-xs font-body text-body-sm text-light-text-muted truncate"><Monitor className="w-[13px] h-[13px] shrink-0" aria-hidden="true" />{d.pcName}</span>
                  <span><StatusPill group={d.group} /></span>
                </span>
                {viewersOf.get(d.id) ? <span className="font-label text-label-sm text-status-live-text whitespace-nowrap">{viewersOf.get(d.id)} watching</span> : null}
                {s.liveEnabled && leftMin > 0
                  ? <Link href={`/devices/${d.id}/live`} aria-label={`Watch ${d.employeeName} (${d.pcName})`} className="px-md py-xs rounded-md bg-light-primary text-light-on-primary font-label text-label-md hover:opacity-90">Watch</Link>
                  : <span title={!s.liveEnabled ? 'Live view is off' : 'Daily limit reached'} aria-label={`Watch ${d.employeeName}: ${!s.liveEnabled ? 'live view is off' : 'daily limit reached'}`} className="px-md py-xs rounded-md bg-light-primary/40 text-light-on-primary font-label text-label-md cursor-not-allowed">Watch</span>}
              </li>
            ))}
          </ul>
        )}
      </Card>

    </main>
  );
}

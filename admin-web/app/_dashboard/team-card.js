'use client';
import Link from 'next/link';
import { useState } from 'react';
import { Avatar, StatusPill, FILL } from './ui';

const SHOW = 8;

/**
 * Team list: status, today's timeline, time at work and productivity per employee, needs-attention first.
 * rows come pre-formatted from the server (IST strings), so server and browser render the same text.
 */
export default function TeamCard({ rows, ticks, nowPct, showTimeline, atWorkLabel }) {
  const [tab, setTab] = useState('all');
  const online = rows.filter((r) => r.group !== 'offline');
  const offline = rows.filter((r) => r.group === 'offline');
  const list = tab === 'online' ? online : tab === 'offline' ? offline : rows;
  const shown = list.slice(0, SHOW);
  const tabs = [['all', `All ${rows.length}`], ['online', `Online ${online.length}`], ['offline', `Offline ${offline.length}`]];
  const th = 'px-md py-sm font-body text-body-sm text-light-text-muted font-normal text-left whitespace-nowrap';

  return (
    <section className="bg-light-surface border border-light-border rounded-lg flex flex-col min-w-0" aria-labelledby="team-h">
      <div className="flex flex-wrap items-center justify-between gap-sm px-lg pt-lg pb-md">
        <h2 id="team-h" className="font-title text-[17px] font-semibold text-light-text">Team</h2>
        <div role="tablist" aria-label="Filter team" className="inline-flex rounded-lg bg-light-surface-muted border border-light-border p-[3px]">
          {tabs.map(([k, l]) => (
            <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k)}
              className={`px-md py-xs rounded-md font-label text-label-md tabular-nums ${tab === k ? 'bg-light-surface text-light-text shadow-[0_1px_2px_rgba(16,24,40,0.08)]' : 'text-light-text-muted hover:text-light-text'}`}>
              {l}
            </button>
          ))}
        </div>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full border-collapse min-w-[640px]">
          <thead className="bg-light-surface-muted/70 border-y border-light-border">
            <tr>
              <th scope="col" className={`${th} pl-lg`}>Employee</th>
              <th scope="col" className={th}>Status</th>
              {showTimeline ? (
                <th scope="col" className={`${th} w-[30%]`}>
                  <span className="relative block h-base" aria-label="Today's timeline">
                    {ticks.map((t) => (
                      <span key={t.label} className="absolute -translate-x-1/2 font-body text-[11px] text-light-text-muted tabular-nums" style={{ left: `${t.pct}%` }}>{t.label}</span>
                    ))}
                  </span>
                </th>
              ) : <th scope="col" className={`${th} text-right`}>Days at work</th>}
              <th scope="col" className={`${th} text-right`}>{atWorkLabel}</th>
              <th scope="col" className={`${th} text-right pr-lg`}>Productivity</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-light-border">
            {shown.length === 0 && (
              <tr><td colSpan={5} className="px-lg py-xl text-center font-body text-body-md text-light-text-muted">
                {rows.length === 0 ? 'No employees have a monitored PC yet: assign PCs in Devices.' : 'Nobody in this list right now.'}
              </td></tr>
            )}
            {shown.map((r) => (
              <tr key={r.id} className="hover:bg-light-surface-muted/60">
                <td className="pl-lg pr-md py-md">
                  <Link href={`/people/${r.id}`} className="flex items-center gap-md min-w-0 group">
                    <Avatar name={r.name} initials={r.initials} />
                    <span className="min-w-0 flex flex-col">
                      <span className="font-label text-label-lg text-light-text truncate group-hover:text-light-primary">{r.name}</span>
                      <span className="font-body text-body-sm text-light-text-muted truncate">{r.department}</span>
                    </span>
                  </Link>
                </td>
                <td className="px-md py-md whitespace-nowrap">
                  <StatusPill group={r.group} />
                  <div className="mt-[2px] font-body text-body-sm text-light-text-muted">{r.statusNote}</div>
                </td>
                {showTimeline ? (
                  <td className="px-md py-md">
                    <div className="relative h-[16px] rounded-sm bg-fill-track overflow-hidden" role="img" aria-label={r.timelineLabel}>
                      {r.segments.map((s, i) => (
                        <span key={i} title={s.title} className={`absolute inset-y-0 ${FILL[s.group]}`} style={{ left: `${s.left}%`, width: `${s.width}%` }} />
                      ))}
                      {nowPct !== null && <span className="absolute inset-y-[-2px] w-[2px] bg-light-text-muted/60" style={{ left: `${nowPct}%` }} aria-hidden="true" />}
                    </div>
                  </td>
                ) : <td className="px-md py-md text-right font-body text-body-md text-light-text tabular-nums">{r.days}</td>}
                <td className="px-md py-md text-right font-label text-label-lg text-light-text tabular-nums whitespace-nowrap">{r.atWork}</td>
                <td className={`pl-md pr-lg py-md text-right font-label text-label-lg tabular-nums ${r.prodClass}`}>{r.productivity}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="mt-auto flex flex-wrap items-center justify-between gap-sm px-lg py-md border-t border-light-border">
        <span className="font-body text-body-sm text-light-text-muted">{`Showing ${shown.length} of ${list.length} · needs attention first`}</span>
        <Link href="/people" className="font-label text-label-md text-light-primary hover:underline">View all {rows.length} people →</Link>
      </div>
    </section>
  );
}

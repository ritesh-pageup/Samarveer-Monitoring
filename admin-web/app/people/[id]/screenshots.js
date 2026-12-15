'use client';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import { Camera, ChevronLeft, ChevronRight, Clock, Grid2X2, Grid3X3, X } from 'lucide-react';
import SafeImg from '@/components/SafeImg';
import { RequestScreenshotButton } from './parts';

// Employee · Screenshots: the same features as Device -> Screenshots (time window, request, grid density, hour
// groups, preview with arrow keys, load older), in the People pages' style.

const segBox = 'inline-flex items-center h-[40px] rounded-lg bg-light-surface-muted border border-light-border p-[3px]';
const segBtn = (on) => `px-md py-xs rounded-md font-label text-label-md ${on ? 'bg-light-surface text-light-text shadow-[0_1px_2px_rgba(16,24,40,0.08)]' : 'text-light-text-muted hover:text-light-text'}`;

/** Last 24 h / 6 h / hour, top right of the tab row (instead of the day picker: screenshots are kept 24 h). */
export function ShotWindow({ value }) {
  const router = useRouter();
  const pathname = usePathname();
  const sp = useSearchParams();
  const go = (win) => {
    const next = new URLSearchParams(sp.toString());
    next.set('tab', 'screenshots');
    next.delete('n');
    if (win === '24h') next.delete('win'); else next.set('win', win);
    router.push(`${pathname}?${next}`, { scroll: false });
  };
  return (
    <div role="tablist" aria-label="Time window" className={segBox}>
      {[['24h', 'Last 24 h'], ['6h', 'Last 6 h'], ['1h', 'Last hour']].map(([k, l]) => (
        <button key={k} type="button" role="tab" aria-selected={value === k} onClick={() => go(k)} className={segBtn(value === k)}>{l}</button>
      ))}
    </div>
  );
}

export default function ScreenshotsTab({ name, pc, data }) {
  const router = useRouter();
  const pathname = usePathname();
  const sp = useSearchParams();
  const [grid, setGrid] = useState('compact');
  const [lightbox, setLightbox] = useState(-1);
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
  const loadOlder = () => {
    const next = new URLSearchParams(sp.toString());
    next.set('tab', 'screenshots');
    next.set('n', String(data.n + 60));
    router.push(`${pathname}?${next}`, { scroll: false });
  };
  const shot = data.items[lightbox];
  const canRequest = Boolean(pc?.online);

  return (
    <section aria-label="Screenshots" className="flex flex-col gap-lg">
      <div className="bg-light-surface border border-light-border rounded-lg px-lg py-md flex flex-wrap items-center justify-between gap-base">
        <div className="flex flex-wrap items-center gap-md">
          <h2 className="font-title text-[17px] font-semibold text-light-text">Screenshots</h2>
          <span className="font-body text-body-md text-light-text-muted tabular-nums">
            {data.total} in the {data.window === '1h' ? 'last hour' : `last ${data.window.replace('h', ' h')}`}{data.hasMore ? ` · showing the latest ${data.items.length}` : ''}
            {data.pcs.length ? ` · ${data.pcs.join(', ')}` : ''}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-sm">
          <span className="inline-flex items-center gap-xs px-md py-xs rounded-full bg-light-surface-muted font-body text-body-sm text-light-text-muted">
            <Clock className="w-[14px] h-[14px]" aria-hidden="true" />Kept for 24 hours · one every ~{data.everyMin} min
          </span>
          <div className={segBox} role="group" aria-label="Grid density">
            {[['compact', Grid3X3, 'Compact grid'], ['medium', Grid2X2, 'Larger thumbnails']].map(([k, Icon, l]) => (
              <button key={k} type="button" onClick={() => setGrid(k)} aria-label={l} aria-pressed={grid === k} className={segBtn(grid === k)}>
                <Icon className="w-base h-base" aria-hidden="true" />
              </button>
            ))}
          </div>
          {pc && (
            <RequestScreenshotButton deviceId={pc.id} disabled={!canRequest}
              className="inline-flex items-center gap-sm px-base py-sm rounded-md bg-light-primary text-light-on-primary font-label text-label-md hover:opacity-90">
              <Camera className="w-base h-base" aria-hidden="true" />Request screenshot
            </RequestScreenshotButton>
          )}
        </div>
      </div>

      {groups.length === 0 ? (
        <div className="bg-light-surface border border-light-border rounded-lg p-3xl flex flex-col items-center text-center gap-sm">
          <span className="inline-flex items-center justify-center w-3xl h-3xl rounded-full bg-light-surface-muted text-light-text-muted"><Camera className="w-lg h-lg" aria-hidden="true" /></span>
          {!pc ? (
            <>
              <p className="font-title text-title-md text-light-text">No PC is assigned to {name}</p>
              <p className="font-body text-body-sm text-light-text-muted">Screenshots start once a PC is assigned in Devices.</p>
            </>
          ) : (
            <>
              <p className="font-title text-title-md text-light-text">No screenshots in this period</p>
              <p className="font-body text-body-sm text-light-text-muted">Nothing is captured while the PC is locked, signed out, asleep or offline.</p>
            </>
          )}
        </div>
      ) : groups.map(([hour, shots]) => (
        <div key={hour} className="bg-light-surface border border-light-border rounded-lg p-lg flex flex-col gap-base">
          <h3 className="flex items-center gap-sm font-label text-label-lg text-light-text tabular-nums">
            {hour}<span className="px-sm rounded-full bg-light-surface-muted border border-light-border font-label text-[11px] leading-[16px] text-light-text-muted">{shots.length}</span>
          </h3>
          <div className={`grid gap-base ${grid === 'compact' ? 'grid-cols-2 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-6' : 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4'}`}>
            {shots.map((s) => (
              <button key={s.id} type="button" onClick={() => setLightbox(s.index)} className="text-left group flex flex-col gap-xs rounded-md">
                <span className="relative block aspect-[16/10] rounded-md overflow-hidden border border-light-border bg-light-surface-muted w-full group-hover:ring-2 group-hover:ring-light-primary">
                  <SafeImg src={s.src} alt={`Screenshot of ${name} at ${s.time}`} loading="lazy"
                    className="w-full h-full object-cover object-top group-hover:scale-[1.03] transition-transform duration-150"
                    fallback={<span className="w-full h-full flex items-center justify-center font-body text-body-sm text-light-text-muted">No longer available</span>} />
                  <span className="absolute left-xs bottom-xs px-sm py-[1px] rounded bg-black/70 text-white font-label text-[11px] tabular-nums">{s.time}</span>
                </span>
                <span className="flex items-center justify-between gap-sm font-body text-body-sm text-light-text-muted tabular-nums w-full">
                  <span className="truncate">{s.pc}</span><span>{s.resolution}</span>
                </span>
              </button>
            ))}
          </div>
        </div>
      ))}

      {data.hasMore && (
        <div className="flex justify-center">
          <button type="button" onClick={loadOlder}
            className="px-xl py-sm rounded-md bg-light-surface border border-light-border font-label text-label-md text-light-text hover:bg-light-surface-muted">Load older</button>
        </div>
      )}

      {shot && (
        <div role="dialog" aria-modal="true" aria-label="Screenshot preview" onClick={() => setLightbox(-1)}
          className="fixed inset-0 z-[70] bg-[#0F1216]/95 flex flex-col items-center justify-center p-xl gap-base">
          <button type="button" onClick={() => setLightbox(-1)} aria-label="Close" className="absolute top-base right-base inline-flex items-center justify-center w-[40px] h-[40px] rounded-full bg-white/10 text-white hover:bg-white/20">
            <X className="w-lg h-lg" aria-hidden="true" />
          </button>
          {lightbox > 0 && (
            <button type="button" aria-label="Newer screenshot" onClick={(e) => { e.stopPropagation(); setLightbox((i) => i - 1); }}
              className="absolute left-base top-1/2 -translate-y-1/2 inline-flex items-center justify-center w-[40px] h-[40px] rounded-full bg-white/10 text-white hover:bg-white/20"><ChevronLeft className="w-lg h-lg" aria-hidden="true" /></button>
          )}
          {lightbox < data.items.length - 1 && (
            <button type="button" aria-label="Older screenshot" onClick={(e) => { e.stopPropagation(); setLightbox((i) => i + 1); }}
              className="absolute right-base top-1/2 -translate-y-1/2 inline-flex items-center justify-center w-[40px] h-[40px] rounded-full bg-white/10 text-white hover:bg-white/20"><ChevronRight className="w-lg h-lg" aria-hidden="true" /></button>
          )}
          <SafeImg src={shot.src} alt={`Screenshot of ${name} at ${shot.time}`} onClick={(e) => e.stopPropagation()}
            className="max-w-5xl w-full max-h-[80vh] object-contain rounded-lg border border-white/10"
            fallback={<p className="font-body text-body-md text-white">This screenshot is no longer available.</p>} />
          <p className="flex flex-wrap items-center justify-center gap-sm font-body text-body-md text-white/90 tabular-nums" onClick={(e) => e.stopPropagation()}>
            <span className="font-label">{shot.fullTime}</span><span className="text-white/50">·</span><span>{shot.pc}</span>
            <span className="text-white/50">·</span><span>{shot.resolution}</span>
            <span className="text-white/50">·</span><span>{lightbox + 1} of {data.items.length}</span>
            {shot.src && <><span className="text-white/50">·</span><a href={shot.src} target="_blank" rel="noreferrer" className="underline hover:opacity-80">Open original</a></>}
          </p>
        </div>
      )}
    </section>
  );
}

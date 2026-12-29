import { dur } from '@/lib/format';
import { Card } from '../_dashboard/ui';

// Reports charts (server-rendered HTML / SVG, no chart library), in the Performance tab's style.

export const hm = (min) => (min === null || min === undefined ? '—' : `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(Math.round(min % 60)).padStart(2, '0')}`);
export const dayShort = (d) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', { timeZone: 'UTC', weekday: 'short', day: '2-digit' });
const pctText = (v) => (v === null || v === undefined ? '—' : `${v.toFixed(1)}%`);

export function ChartCard({ title, subtitle, legend, children, className = '' }) {
  return (
    <Card className={`p-lg flex flex-col gap-base min-w-0 ${className}`}>
      <div className="flex flex-wrap items-start justify-between gap-sm">
        <div>
          <h2 className="font-title text-[17px] font-semibold text-light-text">{title}</h2>
          {subtitle && <p className="font-body text-body-sm text-light-text-muted">{subtitle}</p>}
        </div>
        {legend && (
          <span className="flex flex-wrap items-center gap-md font-body text-body-sm text-light-text-muted">
            {legend.map(([l, cls]) => <span key={l} className="flex items-center gap-xs"><span className={`w-[10px] h-[10px] rounded-sm ${cls}`} aria-hidden="true" />{l}</span>)}
          </span>
        )}
      </div>
      {children}
    </Card>
  );
}

function Axis({ ticks, max, height }) {
  return (
    <div className="relative w-[36px] shrink-0 font-body text-[11px] text-light-text-muted" style={{ height }}>
      {ticks.map(([v, l]) => <span key={l} className="absolute right-0 -translate-y-1/2" style={{ top: `${100 - (v * 100) / max}%` }}>{l}</span>)}
    </div>
  );
}

// Many columns (a month): no text inside columns (it can't fit and pushed the bars out of line with the dates);
// values, "No work" and "Not yet" move to the hover tooltip, and dates become "21" over "M".
const DENSE = 14;
const isDay = (k) => /^\d{4}-\d{2}-\d{2}$/.test(String(k));
const rowCls = (dense) => `flex justify-around ${dense ? 'gap-[2px] px-0' : 'gap-xs px-xs'}`;
const colCls = (dense) => `flex-1 min-w-0 ${dense ? '' : 'max-w-[64px]'}`;

function Labels({ cols, dense }) {
  return (
    <div className={`${rowCls(dense)} pt-xs`}>
      {cols.map((c) => {
        const day = dense && isDay(c.key) ? new Date(`${c.key}T00:00:00Z`) : null;
        return (
          <span key={c.key} className={`${colCls(dense)} text-center font-body text-[11px] whitespace-nowrap ${c.bold ? 'font-semibold text-light-text' : 'text-light-text-muted'}`}>
            {day ? (
              <>
                <span className={`block mx-auto max-w-[20px] rounded tabular-nums ${c.bold ? 'bg-light-text text-light-surface' : ''}`}>{day.getUTCDate()}</span>
                <span className="block text-[10px] font-normal text-light-text-muted">{day.toLocaleDateString('en-GB', { timeZone: 'UTC', weekday: 'narrow' })}</span>
              </>
            ) : (
              <>{c.label}{c.sub && <span className="block text-[10px] font-normal text-light-text-muted">{c.sub}</span>}</>
            )}
          </span>
        );
      })}
    </div>
  );
}

/** What an empty column shows: its text when there is room; in a dense chart a faint mark (tooltip has the text). */
function Empty({ text, dense }) {
  if (!dense) return <span className="mb-xs font-body text-[11px] text-light-text-muted whitespace-nowrap">{text}</span>;
  return text === 'Not yet' ? null : <span className="mb-[2px] w-[60%] max-w-[14px] h-[2px] rounded-full bg-light-text-muted/30" aria-hidden="true" />;
}

/** Stacked bars (seconds) with an optional dashed "last period" box beside each. cols: [{ key, label, sub, bold, parts:[[sec, cls]], total, ghost, empty }] */
export function StackedBars({ cols, step = 7200 }) {
  const H = 260;
  const maxSec = Math.max(step, ...cols.map((c) => Math.max(c.total, c.ghost ?? 0)));
  const max = Math.ceil(maxSec / step) * step;
  const ticks = []; for (let v = 0; v <= max; v += step) ticks.push([v, `${v / 3600}h`]);
  const dense = cols.length > DENSE;
  return (
    <div className="flex gap-sm overflow-x-auto pt-sm">
      <Axis ticks={ticks} max={max} height={H} />
      <div className="relative flex-1 min-w-[420px]">
        <div className="relative border-b border-light-border" style={{ height: H }}>
          {ticks.filter(([v]) => v > 0).map(([v, l]) => <span key={l} className="absolute inset-x-0 border-t border-light-border/70" style={{ top: `${100 - (v * 100) / max}%` }} aria-hidden="true" />)}
          <div className={`absolute inset-0 flex items-end ${rowCls(dense)}`}>
            {cols.map((c) => (
              <div key={c.key} className={`relative ${colCls(dense)} h-full flex items-end justify-center gap-[2px]`} title={c.title ?? `${c.label}: ${c.empty ?? dur(c.total)}`}>
                {c.empty ? <Empty text={c.empty} dense={dense} /> : (
                  <>
                    <div className={`relative ${dense ? 'w-[55%] max-w-[16px]' : 'w-[42%]'} h-full flex flex-col justify-end items-center`}>
                      {!dense && c.total > 0 && <span className="mb-[2px] font-label text-[11px] text-light-text whitespace-nowrap">{dur(c.total)}</span>}
                      <div className="w-full flex flex-col-reverse rounded-t-sm overflow-hidden" style={{ height: `${(c.total * 100) / max}%` }}>
                        {c.parts.filter(([s]) => s > 0).map(([s, cls], i) => <span key={i} className={cls} style={{ height: `${(s * 100) / (c.total || 1)}%` }} />)}
                      </div>
                    </div>
                    {c.ghost !== undefined && <span className={`${dense ? 'w-[30%] max-w-[9px]' : 'w-[30%]'} border border-dashed border-light-text-muted/60 rounded-t-sm bg-light-surface-muted/50`} style={{ height: `${(Math.max(0, c.ghost) * 100) / max}%` }} aria-hidden="true" />}
                  </>
                )}
              </div>
            ))}
          </div>
        </div>
        <Labels cols={cols} dense={dense} />
      </div>
    </div>
  );
}

/** Two bars per column (this period, last period), percent. cols: [{ key, label, sub, bold, value, prev, empty }] */
export function PairBars({ cols }) {
  const H = 240;
  const dense = cols.length > DENSE;
  return (
    <div className="flex gap-sm overflow-x-auto pt-sm">
      <Axis ticks={[[100, '100%'], [75, '75%'], [50, '50%'], [25, '25%'], [0, '0%']]} max={100} height={H} />
      <div className="relative flex-1 min-w-[420px]">
        <div className="relative border-b border-light-border" style={{ height: H }}>
          {[25, 50, 75, 100].map((v) => <span key={v} className="absolute inset-x-0 border-t border-light-border/70" style={{ top: `${100 - v}%` }} aria-hidden="true" />)}
          <div className={`absolute inset-0 flex items-end ${rowCls(dense)}`}>
            {cols.map((c) => (
              <div key={c.key} className={`relative ${colCls(dense)} h-full flex items-end justify-center gap-[2px]`} title={`${c.label}: ${c.empty ?? pctText(c.value)}${!c.empty && c.prev !== null && c.prev !== undefined ? ` · before ${pctText(c.prev)}` : ''}`}>
                {c.empty ? <Empty text={c.empty} dense={dense} /> : (
                  <>
                    <div className={`${dense ? 'w-[45%] max-w-[14px]' : 'w-[42%]'} h-full flex flex-col justify-end items-center`}>
                      {!dense && c.value !== null && <span className="mb-[2px] font-label text-[11px] text-light-text whitespace-nowrap">{pctText(c.value)}</span>}
                      <span className="w-full rounded-t-sm bg-[#1D4ED8]" style={{ height: `${c.value ?? 0}%` }} />
                    </div>
                    <span className={`${dense ? 'w-[35%] max-w-[10px]' : 'w-[42%]'} rounded-t-sm bg-[#D0D5DD]`} style={{ height: `${c.prev ?? 0}%` }} aria-hidden="true" />
                  </>
                )}
              </div>
            ))}
          </div>
        </div>
        <Labels cols={cols} dense={dense} />
      </div>
    </div>
  );
}

/** Donut with a big centre value. parts: [[label, value, color]] */
export function Donut({ parts, center, centerLabel, centerCls = 'fill-light-text' }) {
  const total = parts.reduce((a, [, v]) => a + v, 0);
  const R = 62; const C = 2 * Math.PI * R;
  let offset = 0;
  return (
    <svg viewBox="0 0 170 170" className="w-[170px] h-[170px] shrink-0 -rotate-90" role="img" aria-label={parts.map(([l, v]) => `${l} ${dur(v)}${total ? ` (${Math.round((v * 100) / total)}%)` : ''}`).join(', ')}>
      <circle cx="85" cy="85" r={R} fill="none" stroke="#EEF0F4" strokeWidth="22" />
      {total > 0 && parts.filter(([, v]) => v > 0).map(([l, v, c]) => {
        const len = (v / total) * C;
        const el = <circle key={l} cx="85" cy="85" r={R} fill="none" stroke={c} strokeWidth="22" strokeDasharray={`${Math.max(0, len - 1.5)} ${C}`} strokeDashoffset={-offset} />;
        offset += len;
        return el;
      })}
      <g className="rotate-90 origin-center">
        <text x="85" y="86" textAnchor="middle" className={`${centerCls} font-bold`} fontSize="24">{center}</text>
        <text x="85" y="106" textAnchor="middle" className="fill-light-text-muted" fontSize="11">{centerLabel}</text>
      </g>
    </svg>
  );
}

/** Horizontal workday spans: first login -> last logout per row, with the period before as a thin grey line. */
export function SpanChart({ rows, from = 6 * 60, to = 22 * 60 }) {
  const pos = (m) => Math.min(100, Math.max(0, ((m - from) * 100) / (to - from)));
  const ticks = []; for (let m = from; m <= to; m += 120) ticks.push(m);
  return (
    <div className="flex flex-col gap-xs overflow-x-auto">
      <div className="relative min-w-[480px]">
        {ticks.map((m) => <span key={m} className="absolute top-0 bottom-[22px] border-l border-light-border/70" style={{ left: `calc(64px + (100% - 64px) * ${pos(m) / 100})` }} aria-hidden="true" />)}
        {rows.map((r) => (
          <div key={r.key} className="relative flex items-center h-[38px]">
            <span className={`w-[64px] shrink-0 font-body text-body-sm ${r.bold ? 'font-semibold text-light-text' : 'text-light-text-muted'}`}>{r.label}</span>
            <div className="relative flex-1 h-full">
              {r.first === null ? <span className="absolute left-1/2 -translate-x-1/2 top-1/2 -translate-y-1/2 font-body text-[11px] text-light-text-muted">{r.empty ?? 'No work'}</span> : (
                <>
                  <span className="absolute top-[11px] h-[8px] rounded-full bg-[#1D4ED8]" style={{ left: `${pos(r.first)}%`, width: `${Math.max(0.5, pos(r.last) - pos(r.first))}%` }} />
                  <span className="absolute top-[3px] -translate-x-full pr-xs font-label text-[11px] text-light-text tabular-nums" style={{ left: `${pos(r.first)}%` }}>{hm(r.first)}</span>
                  <span className="absolute top-[3px] pl-xs font-label text-[11px] text-light-text tabular-nums" style={{ left: `${pos(r.last)}%` }}>{r.ongoing ? <span className="text-status-working-text">Working now</span> : hm(r.last)}</span>
                </>
              )}
              {r.prevFirst !== null && r.prevFirst !== undefined && <span className="absolute top-[24px] h-[3px] rounded-full bg-[#D0D5DD]" style={{ left: `${pos(r.prevFirst)}%`, width: `${Math.max(0.5, pos(r.prevLast) - pos(r.prevFirst))}%` }} aria-hidden="true" />}
            </div>
          </div>
        ))}
        <div className="relative h-[22px] ml-[64px]">
          {ticks.map((m) => <span key={m} className="absolute -translate-x-1/2 font-body text-[11px] text-light-text-muted tabular-nums" style={{ left: `${pos(m)}%` }}>{hm(m)}</span>)}
        </div>
      </div>
    </div>
  );
}

/** ▲ / ▼ change chip. unit: 'pts' | 'time' (seconds) | 'min' (minutes; earlier = good when goodWhenUp false) */
export function Delta({ value, unit = 'time', goodWhenUp = true, label }) {
  if (value === null || value === undefined || Number.isNaN(value)) return null;
  const tiny = unit === 'pts' ? Math.abs(value) < 0.05 : unit === 'min' ? Math.abs(value) < 1 : Math.abs(value) < 60;
  if (tiny) return <span className="px-sm py-[1px] rounded bg-light-surface-muted text-light-text-muted font-label text-label-sm">same</span>;
  const up = value > 0;
  const good = up === goodWhenUp;
  const text = label ?? (unit === 'pts' ? `${Math.abs(value).toFixed(1)} pts` : unit === 'min' ? `${Math.round(Math.abs(value))}m` : dur(Math.abs(value)));
  return (
    <span className={`inline-flex items-center gap-[3px] px-sm py-[1px] rounded font-label text-label-sm ${good ? 'bg-status-working-bg text-status-working-text' : 'bg-status-offline-bg text-status-offline-text'}`}>
      {label ? null : <span aria-hidden="true">{up ? '▲' : '▼'}</span>}{text}
    </span>
  );
}

export function Glance({ items }) {
  return (
    <Card className="p-lg">
      <h2 className="font-title text-[17px] font-semibold text-light-text">At a glance</h2>
      <dl className="mt-base grid grid-cols-2 lg:grid-cols-5 gap-y-lg lg:divide-x divide-light-border">
        {items.map((it, i) => (
          <div key={it.label} className={i ? 'lg:pl-lg' : ''}>
            <dt className="font-body text-body-sm text-light-text-muted">{it.label}</dt>
            <dd className={`mt-sm font-display text-[30px] leading-[36px] font-bold tabular-nums ${it.cls ?? 'text-light-text'}`}>{it.value}</dd>
            <dd className="mt-xs flex flex-wrap items-center gap-sm font-body text-body-sm text-light-text-muted">{it.delta}{it.note && <span>{it.note}</span>}</dd>
          </div>
        ))}
      </dl>
    </Card>
  );
}

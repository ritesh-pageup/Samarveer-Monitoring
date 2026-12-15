import { dur, fmtTime } from '@/lib/format';
import { Card } from '../../_dashboard/ui';

// Performance tab (design: People detail · Performance, day and week views). Server-rendered charts in plain
// HTML/SVG; data from employeePerformance() in server-core.

const pct = (v) => (v === null || v === undefined ? '—' : `${v.toFixed(1)}%`);
const hhmm = (min) => (min === null || min === undefined ? '—' : `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(Math.round(min % 60)).padStart(2, '0')}`);
const short = (day) => new Date(`${day}T00:00:00Z`).toLocaleDateString('en-GB', { timeZone: 'UTC', weekday: 'short', day: 'numeric' });
const shortList = (days) => (days.length <= 3 ? days.map(short).join(', ') : `${days.slice(0, 2).map(short).join(', ')} +${days.length - 2}`);
const minutes = (sec) => Math.round(sec / 60);

/** ▲ 9m / ▼ 4.1 pts chip: green when the change is good, red when bad. */
function Delta({ value, unit = 'time', goodWhenUp = true, text }) {
  if (text) return <span className={`px-sm py-[1px] rounded font-label text-label-sm ${text.cls}`}>{text.label}</span>;
  if (value === null || value === undefined || Number.isNaN(value)) return null;
  const up = value > 0;
  const zero = unit === 'pts' ? Math.abs(value) < 0.05 : Math.abs(value) < 60;
  if (zero) return <span className="px-sm py-[1px] rounded bg-light-surface-muted text-light-text-muted font-label text-label-sm">same</span>;
  const good = up === goodWhenUp;
  const label = unit === 'pts' ? `${Math.abs(value).toFixed(1)} pts` : dur(Math.abs(value));
  return (
    <span className={`inline-flex items-center gap-[3px] px-sm py-[1px] rounded font-label text-label-sm ${good ? 'bg-status-working-bg text-status-working-text' : 'bg-status-offline-bg text-status-offline-text'}`}>
      <span aria-hidden="true">{up ? '▲' : '▼'}</span>{label}
    </span>
  );
}

function Glance({ items }) {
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

/** Productivity bars with a 0-100% axis and the target line. bars: [{ key, label, value, bold }] */
function ProductivityBars({ title, bars, target }) {
  const H = 180;
  return (
    <Card className="p-lg flex flex-col gap-base min-w-0">
      <div className="flex flex-wrap items-center justify-between gap-sm">
        <h2 className="font-title text-[17px] font-semibold text-light-text">{title}</h2>
        <span className="flex items-center gap-md font-body text-body-sm text-light-text-muted">
          <span className="flex items-center gap-xs"><span className="w-[10px] h-[10px] rounded-sm bg-[#4C7DF0]" aria-hidden="true" />Productivity</span>
          <span className="flex items-center gap-xs"><span className="w-[14px] h-[2px] bg-light-text-muted" aria-hidden="true" />{target}% target</span>
        </span>
      </div>
      {bars.length === 0 ? <p className="py-xl font-body text-body-md text-light-text-muted">No time at work in this period.</p> : (
        <div className="flex gap-sm pt-sm">
          <div className="relative w-[36px] shrink-0 font-body text-[11px] text-light-text-muted" style={{ height: H }}>
            {[100, 50, 0].map((v) => <span key={v} className="absolute right-0 -translate-y-1/2" style={{ top: `${100 - v}%` }}>{v}%</span>)}
          </div>
          <div className="relative flex-1 min-w-0">
            <div className="relative border-b border-light-border" style={{ height: H }}>
              <span className="absolute inset-x-0 border-t border-light-border/70" style={{ top: '50%' }} aria-hidden="true" />
              <span className="absolute inset-x-0 border-t border-dashed border-light-text-muted/70" style={{ top: `${100 - target}%` }} aria-hidden="true" />
              <div className="absolute inset-0 flex items-end justify-around gap-sm px-sm">
                {bars.map((b) => (
                  <div key={b.key} className="relative flex-1 max-w-[44px] flex flex-col items-center justify-end h-full" title={`${b.label}: ${pct(b.value)}`}>
                    <span className={`mb-[2px] font-label text-[11px] tabular-nums ${b.value < 50 ? 'text-light-danger' : 'text-light-text-muted'}`}>{Math.round(b.value)}%</span>
                    <span className={`w-full rounded-t-sm ${b.value < 50 ? 'bg-fill-offline' : 'bg-[#4C7DF0]'}`} style={{ height: `${Math.max(1, b.value)}%` }} />
                  </div>
                ))}
              </div>
            </div>
            <div className="flex justify-around gap-sm px-sm pt-xs">
              {bars.map((b) => <span key={b.key} className={`flex-1 max-w-[44px] text-center font-body text-[11px] whitespace-nowrap ${b.bold ? 'font-semibold text-light-text' : 'text-light-text-muted'}`}>{b.label}</span>)}
            </div>
          </div>
        </div>
      )}
    </Card>
  );
}

/** Donut of active / idle / break with the active share in the middle. */
function WhereTimeWent({ active, idle, brk }) {
  const total = active + idle + brk;
  const parts = [['Active', active, '#1FAF7A'], ['Idle', idle, '#F59E0B'], ['On break', brk, '#6366F1']];
  const R = 56; const C = 2 * Math.PI * R;
  let offset = 0;
  return (
    <Card className="p-lg flex flex-col gap-base">
      <h2 className="font-title text-[17px] font-semibold text-light-text">Where work time went</h2>
      {total === 0 ? <p className="py-xl font-body text-body-md text-light-text-muted">No time at work in this period.</p> : (
        <div className="flex flex-col sm:flex-row items-center gap-lg">
          <svg viewBox="0 0 150 150" className="w-[150px] h-[150px] shrink-0 -rotate-90" role="img"
            aria-label={parts.map(([l, v]) => `${l} ${Math.round((v * 100) / total)}%`).join(', ')}>
            <circle cx="75" cy="75" r={R} fill="none" stroke="#EEF0F4" strokeWidth="20" />
            {parts.filter(([, v]) => v > 0).map(([l, v, c]) => {
              const len = (v / total) * C;
              const el = <circle key={l} cx="75" cy="75" r={R} fill="none" stroke={c} strokeWidth="20" strokeDasharray={`${Math.max(0, len - 1.5)} ${C}`} strokeDashoffset={-offset} />;
              offset += len;
              return el;
            })}
            <g className="rotate-90 origin-center">
              <text x="75" y="74" textAnchor="middle" className="fill-light-text font-bold" fontSize="20">{pct((active * 100) / (active + idle || 1))}</text>
              <text x="75" y="92" textAnchor="middle" className="fill-light-text-muted" fontSize="11">active</text>
            </g>
          </svg>
          <dl className="flex-1 w-full flex flex-col gap-md">
            {parts.map(([l, v, c]) => (
              <div key={l} className="flex items-center justify-between gap-sm">
                <dt className="flex items-start gap-sm">
                  <span className="mt-[5px] w-[10px] h-[10px] rounded-sm" style={{ background: c }} aria-hidden="true" />
                  <span className="flex flex-col leading-tight">
                    <span className="font-body text-body-sm text-light-text-muted">{l}</span>
                    <span className={`font-label text-label-lg ${v ? 'text-light-text' : 'text-light-text-muted'}`}>{dur(v)}</span>
                  </span>
                </dt>
                <dd className="font-body text-body-sm text-light-text-muted tabular-nums">{((v * 100) / total).toFixed(1)}%</dd>
              </div>
            ))}
          </dl>
        </div>
      )}
    </Card>
  );
}

/**
 * Stacked bars (active / idle / break) on a time axis. cols: [{ key, label, bold, parts: [[seconds, class]], total, usual }]
 * max: axis maximum in seconds, ticks: [[seconds, label]].
 */
function StackedBars({ title, legend, cols, max, ticks, totals = false }) {
  const H = 170;
  return (
    <Card className="p-lg flex flex-col gap-base">
      <div className="flex flex-wrap items-center justify-between gap-sm">
        <h2 className="font-title text-[17px] font-semibold text-light-text">{title}</h2>
        <span className="flex flex-wrap items-center gap-md font-body text-body-sm text-light-text-muted">
          {legend.map(([l, cls]) => <span key={l} className="flex items-center gap-xs"><span className={`w-[10px] h-[10px] rounded-sm ${cls}`} aria-hidden="true" />{l}</span>)}
        </span>
      </div>
      <div className="flex gap-sm overflow-x-auto pt-sm">
        <div className="relative w-[36px] shrink-0 font-body text-[11px] text-light-text-muted" style={{ height: H }}>
          {ticks.map(([v, l]) => <span key={l} className="absolute right-0 -translate-y-1/2" style={{ top: `${100 - (v * 100) / max}%` }}>{l}</span>)}
        </div>
        <div className="relative flex-1 min-w-[480px]">
          <div className="relative border-b border-light-border" style={{ height: H }}>
            {ticks.filter(([v]) => v > 0).map(([v, l]) => <span key={l} className="absolute inset-x-0 border-t border-light-border/70" style={{ top: `${100 - (v * 100) / max}%` }} aria-hidden="true" />)}
            <div className="absolute inset-0 flex items-end justify-around gap-xs px-xs">
              {cols.map((c) => (
                <div key={c.key} className="relative flex-1 max-w-[46px] h-full flex flex-col justify-end items-center" title={c.title}>
                  {c.usual > 0 && (
                    <span className="absolute bottom-0 inset-x-[2px] border border-dashed border-light-text-muted/60 rounded-sm" style={{ height: `${Math.min(100, (c.usual * 100) / max)}%` }} aria-hidden="true" />
                  )}
                  {totals && c.total > 0 && <span className="relative mb-[2px] font-label text-[11px] text-light-text-muted whitespace-nowrap">{dur(c.total)}</span>}
                  <div className="relative w-[70%] flex flex-col-reverse" style={{ height: `${Math.min(100, (c.total * 100) / max)}%` }}>
                    {c.parts.filter(([s]) => s > 0).map(([s, cls], i) => <span key={i} className={cls} style={{ height: `${(s * 100) / (c.total || 1)}%` }} />)}
                  </div>
                </div>
              ))}
            </div>
          </div>
          <div className="flex justify-around gap-xs px-xs pt-xs">
            {cols.map((c) => <span key={c.key} className={`flex-1 max-w-[46px] text-center font-body text-[11px] whitespace-nowrap ${c.bold ? 'font-semibold text-light-text' : 'text-light-text-muted'}`}>{c.label}</span>)}
          </div>
        </div>
      </div>
    </Card>
  );
}

function Highlights({ items }) {
  return (
    <Card className="p-lg">
      <h2 className="font-title text-[17px] font-semibold text-light-text">Highlights</h2>
      <dl className="mt-base grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-y-lg xl:divide-x divide-light-border">
        {items.map((it, i) => (
          <div key={it.label} className={i ? 'xl:pl-lg' : ''}>
            <dt className="font-body text-body-sm text-light-text-muted">{it.label}</dt>
            <dd className={`mt-xs font-display text-[22px] leading-[28px] font-bold ${it.cls ?? 'text-light-text'}`}>{it.value}</dd>
            <dd className="font-body text-body-sm text-light-text-muted">{it.note}</dd>
          </div>
        ))}
      </dl>
    </Card>
  );
}

const prodCls = (v, target) => (v === null ? 'text-light-text-muted' : v < 50 ? 'text-light-danger' : v < target ? 'text-status-idle-text' : 'text-status-working-text');
const axis = (maxSec, step) => {
  const max = Math.max(step, Math.ceil(maxSec / step) * step);
  const ticks = [];
  for (let v = 0; v <= max; v += step) ticks.push([v, step >= 3600 ? `${v / 3600}h` : `${v / 60}m`]);
  return { max, ticks };
};

export default function PerformanceTab({ perf, isToday }) {
  const target = perf.productivityTarget;
  const late = hhmm(perf.lateAfterMin);

  if (perf.day) {
    const d = perf.day; const u = perf.usual;
    const firstMin = d.first ? (new Date(d.first).getTime() + 19800000) % 86400000 / 60000 : null;
    const firstDiff = u && firstMin !== null ? Math.round(firstMin - u.firstMin) : null;
    const items = [
      { label: 'Productivity', value: pct(d.productivity), cls: d.productivity === null ? 'text-light-text-muted' : undefined,
        delta: u && d.productivity !== null ? <Delta value={d.productivity - u.productivity} unit="pts" /> : null, note: u ? 'vs usual' : 'no history yet' },
      { label: 'Time at work', value: d.working ? dur(d.working) : '—', delta: u && d.working ? <Delta value={d.working - u.working} /> : null, note: u ? 'vs usual' : '' },
      { label: isToday ? 'Idle so far' : 'Idle', value: d.working ? dur(d.idle) : '—', delta: u && d.working ? <Delta value={d.idle - u.idle} goodWhenUp={false} /> : null, note: u ? 'vs usual' : '' },
      { label: 'Longest idle', value: d.longestIdle ? dur(d.longestIdle.sec) : '—',
        delta: d.longestIdle ? <Delta text={d.longestIdle.sec >= perf.idleLimitMinutes * 60 ? { label: 'Over limit', cls: 'bg-status-offline-bg text-status-offline-text' } : { label: 'Within limit', cls: 'bg-status-working-bg text-status-working-text' }} /> : null,
        note: u ? `usual ${dur(u.longestIdle)}` : `limit ${perf.idleLimitMinutes}m` },
      { label: 'First in', value: d.first ? fmtTime(d.first) : '—', cls: d.late ? 'text-status-idle-text' : undefined,
        delta: firstDiff !== null && Math.abs(firstDiff) >= 1 ? <Delta text={{ label: `${Math.abs(firstDiff) >= 60 ? dur(Math.abs(firstDiff) * 60) : `${Math.abs(firstDiff)}m`} ${firstDiff < 0 ? 'earlier' : 'later'}`, cls: firstDiff < 0 ? 'bg-status-working-bg text-status-working-text' : 'bg-[#FEF3C7] text-status-idle-text' }} /> : null,
        note: d.first ? (u ? 'vs usual' : (d.late ? `late (after ${late})` : `on time (by ${late})`)) : '' },
    ];
    // hours to show: 08-19, widened to any hour with work or a usual value
    const used = perf.hours.filter((h) => h.active + h.idle > 0 || h.usual >= 60).map((h) => h.hour);
    const lo = Math.min(8, ...used); const hi = Math.max(19, ...used);
    const shown = perf.hours.filter((h) => h.hour >= lo && h.hour <= hi);
    const nowHour = isToday ? Math.floor(((perf.now + 19800000) % 86400000) / 3600000) : null;
    const prodBars = perf.hours.filter((h) => h.active + h.idle >= 60).map((h) => ({ key: h.hour, label: `${String(h.hour).padStart(2, '0')}:00`, value: h.productivity, bold: h.hour === nowHour }));
    const best = perf.bestHour; const worst = perf.worstHour;
    const hourRange = (h) => `${String(h).padStart(2, '0')}:00 – ${h === nowHour ? fmtTime(perf.now) : `${String(h + 1).padStart(2, '0')}:00`}`;
    return (
      <>
        <Glance items={items} />
        <div className="grid grid-cols-1 xl:grid-cols-[1.75fr_1fr] gap-lg items-start">
          <ProductivityBars title="Productivity by hour" bars={prodBars} target={target} />
          <WhereTimeWent active={d.active} idle={d.idle} brk={d.break} />
        </div>
        <StackedBars title="Minutes per hour" legend={[['Active', 'bg-fill-working'], ['Idle', 'bg-fill-idle'], ['Usual', 'border border-dashed border-light-text-muted bg-transparent']]}
          max={3600} ticks={[[0, '0m'], [1800, '30m'], [3600, '60m']]}
          cols={shown.map((h) => ({
            key: h.hour, label: `${String(h.hour).padStart(2, '0')}:00`, bold: h.hour === nowHour, total: h.active + h.idle, usual: h.usual,
            parts: [[h.active, 'bg-fill-working'], [h.idle, 'bg-fill-idle']],
            title: `${String(h.hour).padStart(2, '0')}:00 · active ${minutes(h.active)}m, idle ${minutes(h.idle)}m${h.usual ? ` · usual ${minutes(h.usual)}m` : ''}`,
          }))} />
        <Highlights items={[
          { label: 'Best hour', value: best ? pct(best.productivity).replace('.0%', '%') : '—', cls: best ? 'text-status-working-text' : 'text-light-text-muted', note: best ? hourRange(best.hour) : '—' },
          { label: 'Lowest hour', value: worst && worst !== best ? pct(worst.productivity).replace('.0%', '%') : '—', cls: worst && worst !== best ? prodCls(worst.productivity, target) : 'text-light-text-muted', note: worst && worst !== best ? hourRange(worst.hour) : '—' },
          { label: 'Arrival', value: d.first ? (d.late ? 'Late' : 'On time') : '—', cls: d.late ? 'text-status-idle-text' : undefined, note: d.first ? `${fmtTime(d.first)} · by ${late}` : (d.workDay ? 'not in' : 'not a work day') },
          { label: 'Idle alerts', value: String(d.idleAlerts.length), cls: d.idleAlerts.length ? 'text-status-idle-text' : undefined, note: d.idleAlerts.length ? d.idleAlerts.map((t) => fmtTime(t)).join(', ') : `none over ${perf.idleLimitMinutes}m` },
          { label: 'Longest idle', value: d.longestIdle ? dur(d.longestIdle.sec) : '—', cls: d.longestIdle && d.longestIdle.sec >= perf.idleLimitMinutes * 60 ? 'text-light-danger' : undefined,
            note: d.longestIdle ? (d.longestIdle.ongoing ? 'Ongoing' : `${fmtTime(d.longestIdle.start)} – ${fmtTime(d.longestIdle.end)}`) : '—' },
          { label: 'Breaks', value: String(d.breakCount), note: d.breakCount ? dur(d.break) : '—' },
        ]} />
      </>
    );
  }

  // ---- week / month / custom
  const r = perf.range; const p = perf.previous;
  const vs = { week: 'vs last week', month: 'vs last month', custom: 'vs previous period' }[perf.period.mode];
  const firstDiff = p && r.avgFirstMin !== null && p.avgFirstMin !== null ? Math.round(r.avgFirstMin - p.avgFirstMin) : null;
  const items = [
    { label: 'Productivity', value: pct(r.productivity), cls: r.productivity === null ? 'text-light-text-muted' : undefined,
      delta: p && r.productivity !== null ? <Delta value={r.productivity - p.productivity} unit="pts" /> : null, note: p ? vs : 'no earlier data' },
    { label: 'Avg full day', value: r.avgFullDay ? dur(r.avgFullDay) : '—', delta: p && r.avgFullDay ? <Delta value={r.avgFullDay - p.avgFullDay} /> : null, note: p ? vs : '' },
    { label: 'Avg idle per day', value: r.avgIdle !== null ? dur(r.avgIdle) : '—', delta: p && r.avgIdle !== null ? <Delta value={r.avgIdle - p.avgIdle} goodWhenUp={false} /> : null, note: p ? vs : '' },
    { label: 'Days present', value: `${r.presentOfWork} of ${r.workDays}`, cls: r.workDays === 0 ? 'text-light-text-muted' : undefined,
      delta: r.late.length ? <Delta text={{ label: `${r.late.length} late`, cls: 'bg-[#FEF3C7] text-status-idle-text' }} /> : null, note: r.late.length ? shortList(r.late) : (r.workDays ? 'no late arrivals' : '') },
    { label: 'Avg first in', value: hhmm(r.avgFirstMin), cls: r.avgFirstMin === null ? 'text-light-text-muted' : undefined,
      delta: firstDiff !== null && Math.abs(firstDiff) >= 1 ? <Delta text={{ label: `${Math.abs(firstDiff)}m ${firstDiff < 0 ? 'earlier' : 'later'}`, cls: firstDiff < 0 ? 'bg-status-working-bg text-status-working-text' : 'bg-[#FEF3C7] text-status-idle-text' }} /> : null,
      note: p && firstDiff !== null ? vs : '' },
  ];
  const todayIst = new Date(perf.now + 19800000).toISOString().slice(0, 10);
  const label = (day) => (perf.period.days > 14 ? String(Number(day.slice(8))) : short(day));
  const prodBars = perf.days.filter((x) => x.working > 0).map((x) => ({ key: x.day, label: label(x.day), value: x.productivity, bold: x.day === todayIst }));
  const maxDay = Math.max(0, ...perf.days.map((x) => x.active + x.idle + x.break));
  const { max, ticks } = axis(maxDay, maxDay > 6 * 3600 ? 4 * 3600 : 2 * 3600);
  return (
    <>
      <Glance items={items} />
      <div className="grid grid-cols-1 xl:grid-cols-[1.75fr_1fr] gap-lg items-start">
        <ProductivityBars title="Productivity by day" bars={prodBars} target={target} />
        <WhereTimeWent active={r.active} idle={r.idle} brk={r.break} />
      </div>
      <StackedBars title="Hours per day" legend={[['Active', 'bg-fill-working'], ['Idle', 'bg-fill-idle'], ['Break', 'bg-fill-break']]}
        max={max} ticks={ticks} totals
        cols={perf.days.map((x) => ({
          key: x.day, label: label(x.day), bold: x.day === todayIst, total: x.active + x.idle + x.break, usual: 0,
          parts: [[x.active, 'bg-fill-working'], [x.idle, 'bg-fill-idle'], [x.break, 'bg-fill-break']],
          title: `${short(x.day)} · active ${dur(x.active)}, idle ${dur(x.idle)}, break ${dur(x.break)}${x.first ? ` · in ${fmtTime(x.first)}${x.late ? ' (late)' : ''}` : x.workDay ? ' · absent' : ''}`,
        }))} />
      <Highlights items={[
        { label: 'Best day', value: r.bestDay ? pct(r.bestDay.productivity) : '—', cls: r.bestDay ? 'text-status-working-text' : 'text-light-text-muted', note: r.bestDay ? short(r.bestDay.day) : '—' },
        { label: 'Lowest day', value: r.worstDay && r.worstDay.day !== r.bestDay?.day ? pct(r.worstDay.productivity) : '—',
          cls: r.worstDay && r.worstDay.day !== r.bestDay?.day ? prodCls(r.worstDay.productivity, target) : 'text-light-text-muted', note: r.worstDay && r.worstDay.day !== r.bestDay?.day ? short(r.worstDay.day) : '—' },
        { label: 'Late arrivals', value: String(r.late.length), cls: r.late.length ? 'text-status-idle-text' : undefined, note: r.late.length ? shortList(r.late) : `after ${late}` },
        { label: 'Absences', value: String(r.absences.length), cls: r.absences.length ? 'text-light-danger' : undefined, note: r.absences.length ? shortList(r.absences) : '—' },
        { label: 'Longest idle', value: r.longestIdle ? dur(r.longestIdle.sec) : '—', cls: r.longestIdle && r.longestIdle.sec >= perf.idleLimitMinutes * 60 ? 'text-light-danger' : undefined, note: r.longestIdle ? short(r.longestIdle.day) : '—' },
        { label: 'Total break', value: dur(r.break), note: r.breakDays ? `${r.breakDays} day${r.breakDays === 1 ? '' : 's'}` : '—' },
      ]} />
    </>
  );
}

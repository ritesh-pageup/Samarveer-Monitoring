// Loading placeholders shaped like the real pages (used by each route's loading.js): the layout doesn't jump when the
// data arrives, and a click always gives feedback at once. Server-safe (no hooks). The pulse respects
// prefers-reduced-motion (motion-safe).

const pulse = 'bg-light-surface-muted motion-safe:animate-pulse';

/** One grey block. */
export function Bone({ className = '' }) {
  return <span aria-hidden="true" className={`block rounded-md ${pulse} ${className}`} />;
}

/** The page frame: the same width / padding as the pages, announced to screen readers as loading. */
export function SkeletonPage({ label = 'Loading', children, width = 'max-w-[1600px]' }) {
  return (
    <main className={`flex-1 w-full ${width} mx-auto px-base md:px-2xl py-xl flex flex-col gap-lg`} aria-busy="true">
      <span className="sr-only" role="status">{label}…</span>
      {children}
    </main>
  );
}

/** Title + subtitle, and optionally a row of controls on the right (period picker, buttons). */
export function SkeletonHeader({ controls = 0 }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-base">
      <div className="flex flex-col gap-sm">
        <Bone className="h-[34px] w-[200px]" />
        <Bone className="h-[16px] w-[320px] max-w-[70vw]" />
      </div>
      {controls > 0 && (
        <div className="flex gap-sm">{Array.from({ length: controls }, (_, i) => <Bone key={i} className="h-[36px] w-[110px]" />)}</div>
      )}
    </div>
  );
}

/** A white card. */
export function SkeletonCard({ className = '', children }) {
  return <div className={`bg-light-surface border border-light-border rounded-lg p-lg flex flex-col gap-base ${className}`}>{children}</div>;
}

/** KPI tiles: a label, a big number and a sub-line each. */
export function SkeletonStats({ count = 4 }) {
  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-lg">
      {Array.from({ length: count }, (_, i) => (
        <SkeletonCard key={i}>
          <Bone className="h-[14px] w-[96px]" />
          <Bone className="h-[36px] w-[120px]" />
          <Bone className="h-[12px] w-[70%]" />
        </SkeletonCard>
      ))}
    </div>
  );
}

/** Segmented tabs / filter chips. */
export function SkeletonTabs({ count = 4 }) {
  return <div className="flex flex-wrap gap-sm">{Array.from({ length: count }, (_, i) => <Bone key={i} className="h-[34px] w-[96px] rounded-full" />)}</div>;
}

/** A table: header row + rows with an avatar-ish first cell. */
export function SkeletonTable({ rows = 8, cols = 5, avatar = true }) {
  return (
    <SkeletonCard className="p-0 gap-0">
      <div className="px-lg py-md border-b border-light-border flex gap-lg">
        {Array.from({ length: cols }, (_, i) => <Bone key={i} className={`h-[12px] ${i === 0 ? 'w-[140px]' : 'w-[80px]'}`} />)}
      </div>
      {Array.from({ length: rows }, (_, r) => (
        <div key={r} className="px-lg py-md border-b border-light-border last:border-b-0 flex items-center gap-lg">
          <span className="flex items-center gap-md w-[220px] shrink-0">
            {avatar && <Bone className="w-[32px] h-[32px] rounded-full shrink-0" />}
            <span className="flex flex-col gap-xs flex-1"><Bone className="h-[14px] w-[80%]" /><Bone className="h-[10px] w-[50%]" /></span>
          </span>
          {Array.from({ length: cols - 1 }, (_, i) => <Bone key={i} className="h-[14px] flex-1 max-w-[140px]" />)}
        </div>
      ))}
    </SkeletonCard>
  );
}

/** A chart card: title + bars. */
export function SkeletonChart({ height = 220, bars = 12 }) {
  return (
    <SkeletonCard>
      <Bone className="h-[18px] w-[160px]" />
      <div className="flex items-end gap-[6px]" style={{ height }}>
        {Array.from({ length: bars }, (_, i) => (
          <span key={i} aria-hidden="true" className={`flex-1 rounded-t-md ${pulse}`} style={{ height: `${30 + ((i * 37) % 65)}%` }} />
        ))}
      </div>
    </SkeletonCard>
  );
}

/** A list card: title + rows (alerts, devices, sessions). */
export function SkeletonList({ rows = 5, title = true }) {
  return (
    <SkeletonCard>
      {title && <Bone className="h-[18px] w-[140px]" />}
      <div className="flex flex-col divide-y divide-light-border">
        {Array.from({ length: rows }, (_, i) => (
          <div key={i} className="py-md flex items-center gap-md">
            <Bone className="w-[36px] h-[36px] shrink-0" />
            <span className="flex flex-col gap-xs flex-1"><Bone className="h-[14px] w-[60%]" /><Bone className="h-[10px] w-[40%]" /></span>
            <Bone className="h-[24px] w-[72px] rounded-full" />
          </div>
        ))}
      </div>
    </SkeletonCard>
  );
}

/** Device / screenshot cards: a 16:9 picture + two lines. */
export function SkeletonCardGrid({ count = 9 }) {
  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-base">
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className="rounded-lg border border-light-border bg-light-surface overflow-hidden">
          <span aria-hidden="true" className={`block aspect-[16/9] ${pulse}`} />
          <div className="p-base flex flex-col gap-sm"><Bone className="h-[16px] w-[55%]" /><Bone className="h-[12px] w-[35%]" /><Bone className="h-[12px] w-[70%]" /></div>
        </div>
      ))}
    </div>
  );
}

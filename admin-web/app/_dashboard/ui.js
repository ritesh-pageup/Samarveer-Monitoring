// Small presentational pieces shared by the dashboard's server and client parts (no server-only imports here).

export const FILL = { working: 'bg-fill-working', idle: 'bg-fill-idle', break: 'bg-fill-break', offline: 'bg-fill-offline', online: 'bg-fill-neutral', disabled: 'bg-[#98A2B3]' };
export const LABEL = { working: 'Working', idle: 'Idle', break: 'On break', offline: 'Offline', online: 'Online', disabled: 'Disabled' };
const AVATAR = ['bg-[#8B5CF6]', 'bg-[#F97316]', 'bg-[#10B981]', 'bg-[#6366F1]', 'bg-[#14B8A6]', 'bg-[#EC4899]', 'bg-[#0EA5E9]', 'bg-[#EAB308]'];

const hash = (s) => [...String(s)].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);

/** Initials in a colour picked from the name, so a person keeps their colour everywhere. */
export function Avatar({ name, initials, size = 'md' }) {
  const dim = size === 'sm' ? 'w-[20px] h-[20px] text-[9px]' : 'w-[36px] h-[36px] text-[12px]';
  return (
    <span aria-hidden="true" className={`inline-flex items-center justify-center rounded-full text-white font-semibold shrink-0 ${dim} ${AVATAR[hash(name) % AVATAR.length]}`}>
      {initials}
    </span>
  );
}

/** Solid status pill with a white dot (Working / Idle / On break / Offline / Online). */
export function StatusPill({ group }) {
  return (
    <span className={`inline-flex items-center gap-[6px] px-md py-[3px] rounded-full text-white font-label text-label-md whitespace-nowrap ${FILL[group] ?? FILL.online}`}>
      <span className="w-[6px] h-[6px] rounded-full bg-white" aria-hidden="true" />{LABEL[group] ?? group}
    </span>
  );
}

export function Dot({ group, className = '' }) {
  return <span className={`inline-block w-[8px] h-[8px] rounded-full ${FILL[group]} ${className}`} aria-hidden="true" />;
}

/** Working / idle / break / offline as one bar; `numbers` prints each count inside its part. */
export function StackBar({ counts, numbers = false, height = 'h-[12px]' }) {
  const parts = ['working', 'idle', 'break', 'offline'].filter((g) => counts[g] > 0);
  if (!parts.length) return <div className={`${height} rounded-full bg-fill-track`} />;
  return (
    <div className={`flex gap-[3px] ${height}`} role="img"
      aria-label={parts.map((g) => `${LABEL[g]} ${counts[g]}`).join(', ')}>
      {parts.map((g) => (
        <span key={g} className={`${FILL[g]} rounded-full flex items-center justify-center min-w-[16px] text-white font-label text-[11px] leading-none tabular-nums`}
          style={{ flexGrow: counts[g], flexBasis: 0 }}>
          {numbers ? counts[g] : null}
        </span>
      ))}
    </div>
  );
}

export function Card({ children, className = '', ...rest }) {
  return <section className={`bg-light-surface border border-light-border rounded-lg ${className}`} {...rest}>{children}</section>;
}

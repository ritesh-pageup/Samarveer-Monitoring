// Status pill + LIVE pill (design: UI-example/src/components/StatusBadge.tsx).
const STYLES = {
  Working: { bg: 'bg-status-working-bg', text: 'text-status-working-text', dot: 'bg-status-working-text' },
  Idle: { bg: 'bg-status-idle-bg', text: 'text-status-idle-text', dot: 'bg-status-idle-text' },
  Locked: { bg: 'bg-status-break-bg', text: 'text-status-break-text', dot: 'bg-status-break-text' },
  'Logged out': { bg: 'bg-status-break-bg', text: 'text-status-break-text', dot: 'bg-status-break-text' },
  Asleep: { bg: 'bg-status-asleep-bg', text: 'text-status-asleep-text', dot: 'bg-status-asleep-text' },
  Online: { bg: 'bg-status-online-bg', text: 'text-status-online-text', dot: 'bg-status-online-text' },
  'Shut down': { bg: 'bg-status-offline-bg', text: 'text-status-offline-text', dot: 'bg-status-offline-text' },
  Offline: { bg: 'bg-status-offline-bg', text: 'text-status-offline-text', dot: 'bg-status-offline-text' },
  Disabled: { bg: 'bg-status-disabled-bg', text: 'text-status-disabled-text', dot: 'bg-status-disabled-text' },
};

export function StatusBadge({ status, className = '' }) {
  if (status === 'Unassigned') {
    return (
      <span className={`inline-flex items-center px-md py-xs rounded-full bg-light-surface border border-status-idle-text text-status-idle-text font-label text-label-sm whitespace-nowrap shrink-0 ${className}`}>
        Unassigned
      </span>
    );
  }
  const s = STYLES[status] ?? STYLES.Online;
  return (
    <span className={`inline-flex items-center gap-xs px-md py-xs rounded-full ${s.bg} ${s.text} whitespace-nowrap shrink-0 ${className}`}>
      <span className={`w-sm h-sm rounded-full ${s.dot}`} aria-hidden="true" />
      <span className="font-label text-label-sm">{status}</span>
    </span>
  );
}

export function LiveBadge({ label = 'LIVE', className = '' }) {
  return (
    <span className={`inline-flex items-center gap-xs px-sm py-xs rounded-full bg-status-live-bg text-status-live-text whitespace-nowrap shrink-0 ${className}`}>
      <span className="w-sm h-sm rounded-full bg-status-live-text animate-pulse" aria-hidden="true" />
      <span className="font-label text-label-sm tabular-nums">{label}</span>
    </span>
  );
}

/** Card wrapper used across pages. */
export function Card({ as: Tag = 'section', className = '', children, ...rest }) {
  return <Tag className={`bg-light-surface border border-light-border rounded-md ${className}`} {...rest}>{children}</Tag>;
}

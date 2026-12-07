/** Shared cell formatting for report specs (HTML and PDF show text; Excel uses real numbers/dates). */
const IST = 'Asia/Kolkata';

export function fmtDuration(seconds) {
  if (seconds === null || seconds === undefined) return '';
  const m = Math.round(seconds / 60);
  return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`;
}

export function formatCell(type, v) {
  if (v === null || v === undefined || v === '') return '';
  switch (type) {
    case 'duration': return fmtDuration(v);
    case 'percent': return `${v}%`;
    case 'date': return new Date(`${v}T00:00:00Z`).toLocaleDateString('en-IN', { timeZone: 'UTC', day: '2-digit', month: 'short', year: 'numeric' });
    case 'time': return new Date(v).toLocaleTimeString('en-IN', { timeZone: IST, hour: '2-digit', minute: '2-digit', hour12: false });
    case 'int': return String(v);
    default: return String(v);
  }
}

/** Fraction of a day for an instant's IST wall-clock time (Excel time value). */
export function istTimeFraction(v) {
  const d = new Date(new Date(v).getTime() + 330 * 60000);
  return (d.getUTCHours() * 3600 + d.getUTCMinutes() * 60 + d.getUTCSeconds()) / 86400;
}

/** "Department: Accountant · Status: active employees" style subtitle line. */
export function describeFilters(spec, names = {}) {
  const parts = [`Period: ${spec.period.label}`];
  if (spec.filters.employeeId) parts.push(`Employee: ${names.employee ?? spec.filters.employeeId}`);
  if (spec.filters.designationId) parts.push(`Department: ${names.department ?? spec.filters.designationId}`);
  if (spec.filters.noDesignation) parts.push('Department: No designation');
  parts.push(`Employees: ${spec.filters.status === 'all' ? 'active and inactive' : spec.filters.status}`);
  return parts.join(' · ');
}

// The report form's query parameters <-> buildReport() params (shared by the page and the export route).
export const REPORT_KEYS = ['report', 'period', 'date', 'from', 'to', 'employee', 'department', 'status'];

export function reportParams(get) {
  const out = {};
  for (const k of REPORT_KEYS) {
    const v = get(k);
    if (typeof v === 'string' && v.trim()) out[k] = v.trim();
  }
  return out;
}

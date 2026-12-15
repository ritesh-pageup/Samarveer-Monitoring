// "Last 7 / 30 / 90 days" windows from ?ar= (days) and ?ao= (how many windows back), as used by RangePicker.
const addDays = (d, n) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const dm = (d, year) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', { timeZone: 'UTC', day: 'numeric', month: 'short', ...(year ? { year: 'numeric' } : {}) });

export function rangeParams(one, today, defaultDays = 30) {
  const days = [7, 30, 90].includes(Number(one('ar'))) ? Number(one('ar')) : defaultDays;
  const offset = Math.max(0, Math.min(36, Number.parseInt(one('ao'), 10) || 0));
  const to = addDays(today, -offset * days);
  const from = addDays(to, -(days - 1));
  return {
    days, offset, from, to, defaultDays,
    start: new Date(Date.parse(`${from}T00:00:00+05:30`)),
    end: new Date(Date.parse(`${addDays(to, 1)}T00:00:00+05:30`)),
    label: offset === 0 ? `Last ${days} days` : `${dm(from)} – ${dm(to, true)}`,
  };
}

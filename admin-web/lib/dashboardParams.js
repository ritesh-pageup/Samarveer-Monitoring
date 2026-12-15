import { resolvePeriod, todayIst } from '@monitoring/core';

// Dashboard URL parameters (shared by the page and GET /api/dashboard):
//   period = today | week | month | custom (default today);  from, to = YYYY-MM-DD for custom;
//   dept   = designation id | none (no designation) | empty (all departments)
export const DASHBOARD_TABS = ['today', 'week', 'month', 'custom'];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function dashboardParams(get) {
  const today = todayIst();
  let tab = DASHBOARD_TABS.includes(get('period')) ? get('period') : 'today';
  let period;
  if (tab === 'custom') {
    // A missing or invalid range shows this week up to today.
    const week = resolvePeriod({ period: 'week' }, today);
    try {
      period = resolvePeriod({ period: 'range', from: get('from') || week.from, to: get('to') || (week.to > today ? today : week.to) }, today);
    } catch {
      period = resolvePeriod({ period: 'range', from: week.from, to: week.to > today ? today : week.to }, today);
    }
  } else {
    period = resolvePeriod({ period: tab === 'today' ? 'day' : tab }, today);
  }
  const d = get('dept') || '';
  const dept = d === 'none' ? 'none' : UUID.test(d) ? d.toLowerCase() : null;
  return { tab, period, dept, today };
}

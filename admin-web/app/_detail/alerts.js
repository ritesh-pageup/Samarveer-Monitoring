import { auditView } from '@/lib/audit';
import { dur, fmtTime } from '@/lib/format';

// Alerts & audit tab rows, shared by People -> employee and Devices -> PC (server-side formatting, IST).

const TZ = 'Asia/Kolkata';
const istDayOf = (d) => new Date(new Date(d).getTime() + 19800000).toISOString().slice(0, 10);
const hm = (min) => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(Math.round(min % 60)).padStart(2, '0')}`;

/** alerts from personAlerts() / deviceAlerts(); showPerson adds "· <name>" (a PC's alerts over several people). */
export function alertRows(alerts, today, { showPerson = false } = {}) {
  const at = (d) => `${istDayOf(d) === today ? 'today' : new Date(d).toLocaleDateString('en-GB', { timeZone: TZ, day: 'numeric', month: 'short' })} ${fmtTime(d)}`;
  const when = (a) => {
    const d = a.at ? new Date(a.at) : null;
    const day = d ? istDayOf(d) : a.day;
    const label = day === today ? 'Today' : new Date(`${day}T12:00:00Z`).toLocaleDateString('en-GB', { timeZone: 'UTC', day: 'numeric', month: 'short' });
    return a.kind === 'absent' || !d ? label : `${label}, ${fmtTime(d)}`;
  };
  return alerts.map((a) => {
    const t = {
      absent: ['Absent', 'No activity on a working day'],
      late_start: ['Late start', `First in ${hm(a.firstMin)} · limit ${hm(a.limitMin)}`],
      left_early: ['Left early', `Last active ${hm(a.lastMin + 1)} · day ends ${hm(a.dayEndMin)}`],
      idle: [`Idle for ${dur(a.sec)}, over the ${a.limitMin}m limit`, `Started ${fmtTime(a.at)}${a.pcName ? ` on ${a.pcName}` : ''} · ${a.ongoing ? 'still idle' : `ended ${fmtTime(new Date(new Date(a.at).getTime() + a.sec * 1000))}`}`],
      low_productivity: [`Productivity ${a.productivity?.toFixed(1)}%, below ${a.limit}%`, `${a.today ? 'Today so far' : 'Day total'} · ${dur(a.working)} at work`],
      agent_offline: ['PC stopped reporting', `${a.pcName ?? 'PC'}${a.resolvedAt ? ` · back ${at(a.resolvedAt)}` : ' · still not reporting'}`],
      agent_stopped: ['Agent stopped', `${a.pcName ?? 'PC'}${a.resolvedAt ? ` · back ${at(a.resolvedAt)}` : ''}`],
    }[a.kind] ?? [a.kind, ''];
    return {
      rowKey: `${a.employeeId ?? ''}|${a.key}`, key: a.key, alertId: a.alertId ?? null, employeeId: a.employeeId ?? null, open: a.open, tone: a.tone, when: when(a),
      title: t[0], sub: showPerson && a.employeeName ? `${t[1]} · ${a.employeeName}` : t[1],
      ackText: a.ack ? `Acknowledged by ${a.ack.by ?? 'an admin'} · ${at(a.ack.at)}${a.ack.note ? ` · note: “${a.ack.note}”` : ''}` : null,
      closedText: a.resolvedAt ? `Resolved ${at(a.resolvedAt)}` : '',
    };
  });
}

/** audit_log rows -> PersonAudit rows ("Today, 10:41"). */
export function auditRows(rows, today) {
  return rows.map(auditView).map((r) => ({
    ...r,
    whenText: `${istDayOf(new Date(r.whenMs)) === today ? 'Today' : new Date(r.whenMs).toLocaleDateString('en-GB', { timeZone: TZ, day: 'numeric', month: 'short' })}, ${fmtTime(new Date(r.whenMs))}`,
  }));
}

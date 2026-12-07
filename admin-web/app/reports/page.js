import { REPORTS, buildReport, describeFilters, formatCell, reportFilterOptions, resolvePeriod, todayIst } from '@monitoring/core';
import { pool } from '@/lib/server';
import { reportParams } from '@/lib/reportParams';
import PrintButton from './print-button';

export const dynamic = 'force-dynamic';

const PREVIEW_ROWS = 500;
const NUMERIC = new Set(['duration', 'percent', 'int', 'time']);

export default async function ReportsPage({ searchParams }) {
  const sp = await searchParams;
  const params = { report: 'working-hours', period: 'day', status: 'active', ...reportParams((k) => (Array.isArray(sp[k]) ? sp[k][0] : sp[k])) };
  const today = todayIst();
  const opts = await reportFilterOptions(pool);

  let spec = null;
  let error = null;
  try {
    spec = await buildReport(pool, params);
  } catch (err) {
    if (!err.statusCode) throw err;
    error = err.message;
  }
  const subtitle = spec ? describeFilters(spec, {
    employee: opts.employees.find((e) => e.id === spec.filters.employeeId)?.name,
    department: opts.departments.find((d) => d.id === spec.filters.designationId)?.name,
  }) : '';
  const qs = new URLSearchParams(Object.entries(params).filter(([, v]) => v)).toString();
  let defaultPeriod = null;
  try { defaultPeriod = resolvePeriod(params, today); } catch { /* shown as error above */ }

  return (
    <main className="report-page">
      <header className="no-print">
        <h1>Reports</h1>
        <p className="muted">Working hours, productivity and daily activity, by IST day. Export to Excel or PDF, or print.</p>
      </header>

      <form className="filters no-print" method="get">
        <label>Report
          <select name="report" defaultValue={params.report}>
            {Object.entries(REPORTS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        </label>
        <label>Period
          <select name="period" defaultValue={params.period}>
            <option value="day">Day</option><option value="week">Week (Mon–Sun)</option>
            <option value="month">Month</option><option value="range">Custom range</option>
          </select>
        </label>
        <label>Date (day/week/month) <input type="date" name="date" defaultValue={params.date ?? today} max={today} /></label>
        <label>From (custom) <input type="date" name="from" defaultValue={params.from ?? defaultPeriod?.from ?? today} /></label>
        <label>To (custom) <input type="date" name="to" defaultValue={params.to ?? defaultPeriod?.to ?? today} /></label>
        <label>Employee
          <select name="employee" defaultValue={params.employee ?? ''}>
            <option value="">All employees</option>
            {opts.employees.map((e) => <option key={e.id} value={e.id}>{e.name}{e.employee_no ? ` (${e.employee_no})` : ''}{e.is_active ? '' : ' · inactive'}</option>)}
          </select>
        </label>
        <label>Department
          <select name="department" defaultValue={params.department ?? ''}>
            <option value="">All departments</option>
            {opts.departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
            <option value="none">No designation</option>
          </select>
        </label>
        <label>Employees
          <select name="status" defaultValue={params.status}>
            <option value="active">Active</option><option value="inactive">Inactive</option><option value="all">All</option>
          </select>
        </label>
        <button type="submit">Show</button>
      </form>

      {error && <p className="login-error" role="alert">{error}</p>}
      {spec && (
        <>
          <div className="report-head">
            <div>
              <h2>{spec.title}</h2>
              <p className="muted">{subtitle}</p>
            </div>
            <div className="report-actions no-print">
              <a className="btn" href={`/api/reports/export?format=xlsx&${qs}`}>Excel</a>
              <a className="btn" href={`/api/reports/export?format=pdf&${qs}`}>PDF</a>
              <PrintButton />
            </div>
          </div>
          {spec.rows.length > PREVIEW_ROWS && (
            <p className="notice no-print">Showing the first {PREVIEW_ROWS} of {spec.rows.length} rows. Excel and PDF contain all of them.</p>
          )}
          <table className="report">
            <thead>
              <tr>{spec.columns.map((c) => <th key={c.key} className={NUMERIC.has(c.type) ? 'num' : ''}>{c.label}</th>)}</tr>
            </thead>
            <tbody>
              {spec.rows.length === 0 && <tr><td colSpan={spec.columns.length} className="muted">No data for this period and filters.</td></tr>}
              {spec.rows.slice(0, PREVIEW_ROWS).map((r, i) => (
                <tr key={i} className={r.kind}>
                  {spec.columns.map((c) => (
                    <td key={c.key} className={NUMERIC.has(c.type) ? 'num' : ''}>{formatCell(c.type, r.values[c.key])}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
          {spec.notes.map((n) => <p key={n} className="muted report-note">{n}</p>)}
        </>
      )}
    </main>
  );
}

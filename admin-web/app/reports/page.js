import { FileSpreadsheet, FileText } from 'lucide-react';
import { REPORTS, buildReport, describeFilters, formatCell, reportFilterOptions, resolvePeriod, todayIst } from '@monitoring/core';
import { pool } from '@/lib/server';
import { reportParams } from '@/lib/reportParams';
import PrintButton from './print-button';
import ReportFilters from './report-filters';

export const dynamic = 'force-dynamic';

const PREVIEW_ROWS = 500;
const NUMERIC = new Set(['duration', 'percent', 'int', 'time']);
const btn = 'inline-flex items-center gap-sm px-base py-sm rounded bg-light-surface border border-light-border font-label text-label-md text-light-text hover:bg-light-surface-muted';

// Reports (design: UI-example ReportsView.tsx) on the real report engine: preview here, Excel / PDF via the export API.
export default async function ReportsPage({ searchParams }) {
  const sp = await searchParams;
  const params = { report: 'working-hours', period: 'week', status: 'active', ...reportParams((k) => (Array.isArray(sp[k]) ? sp[k][0] : sp[k])) };
  const today = todayIst();
  // A Custom range with a date missing (old link, hand-edited URL): fill it from the week of the anchor date, up to today.
  if (params.period === 'range' && (!params.from || !params.to)) {
    const week = resolvePeriod({ period: 'week', date: params.date }, today);
    params.from ??= week.from;
    params.to ??= week.to > today ? today : week.to;
  }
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
  let period = null;
  try { period = resolvePeriod(params, today); } catch { /* shown as error */ }

  return (
    <main className="flex-1 w-full max-w-[1600px] mx-auto px-base md:px-xl py-xl flex flex-col gap-base">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-base">
        <div>
          <h1 className="font-display text-display-lg-mobile md:text-display-lg text-light-text">Reports</h1>
          <p className="font-body text-body-md text-light-text-muted">Working hours, productivity and daily activity, by IST day</p>
        </div>
        {spec && (
          <div className="flex flex-wrap items-center gap-sm no-print">
            <a className={btn} href={`/api/reports/export?format=xlsx&${qs}`}><FileSpreadsheet className="w-base h-base text-status-working-text" aria-hidden="true" /><span>Export Excel</span></a>
            <a className={btn} href={`/api/reports/export?format=pdf&${qs}`}><FileText className="w-base h-base text-light-danger" aria-hidden="true" /><span>Export PDF</span></a>
            <PrintButton className={btn} />
          </div>
        )}
      </div>

      <ReportFilters params={params} reports={REPORTS} employees={opts.employees} departments={opts.departments} today={today}
        defaults={{ from: period?.from ?? today, to: period?.to ?? today }} />

      {error && <p role="alert" className="rounded-md bg-status-offline-bg px-base py-md font-body text-body-md text-status-offline-text">{error}</p>}
      {spec && (
        <>
          <div>
            <h2 className="font-title text-title-md text-light-text">{spec.title}</h2>
            <p className="font-body text-body-sm text-light-text-muted">{subtitle}</p>
          </div>
          <section aria-label="Report preview" className="bg-light-surface border border-light-border rounded-md overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead className="bg-light-surface-muted border-b border-light-border">
                  <tr>{spec.columns.map((c) => <th key={c.key} scope="col" className={`px-base py-md font-label text-label-sm text-light-text-muted ${NUMERIC.has(c.type) ? 'text-right' : ''}`}>{c.label}</th>)}</tr>
                </thead>
                <tbody className="divide-y divide-light-border tabular-nums">
                  {spec.rows.length === 0 && (
                    <tr><td colSpan={spec.columns.length} className="px-base py-xl text-center font-body text-body-md text-light-text-muted">No activity in this period for these filters.</td></tr>
                  )}
                  {spec.rows.slice(0, PREVIEW_ROWS).map((r, i) => {
                    const rowCls = r.kind === 'total' ? 'bg-light-surface-muted font-title text-title-md text-light-text border-t-2 border-light-border'
                      : r.kind === 'subtotal' ? 'bg-light-surface-muted font-label text-label-md text-light-text' : 'hover:bg-light-surface-muted font-body text-body-md text-light-text';
                    return (
                      <tr key={i} className={rowCls}>
                        {spec.columns.map((c) => (
                          <td key={c.key} className={`px-base py-md ${NUMERIC.has(c.type) ? 'text-right' : ''}`}>{formatCell(c.type, r.values[c.key])}</td>
                        ))}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <div className="px-base py-md border-t border-light-border font-body text-body-sm text-light-text-muted tabular-nums">
              {spec.rows.length > PREVIEW_ROWS ? `Showing ${PREVIEW_ROWS} of ${spec.rows.length} rows · export for the full report` : `${spec.rows.length} rows`}
            </div>
          </section>
          {spec.notes.map((n) => <p key={n} className="font-body text-body-sm text-light-text-muted">{n}</p>)}
        </>
      )}
    </main>
  );
}

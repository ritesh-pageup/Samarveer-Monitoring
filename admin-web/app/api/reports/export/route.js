import { audit, buildReport, describeFilters, reportFilterOptions } from '@monitoring/core';
import { renderPdf, renderXlsx } from '@monitoring/core/export';
import { handle, pool } from '@/lib/server';
import { reportParams } from '@/lib/reportParams';
import { clientIp, getAdmin } from '@/lib/session';

export const dynamic = 'force-dynamic';

const TYPES = {
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pdf: 'application/pdf',
};

/** GET /api/reports/export?format=xlsx|pdf&report=...&period=...  (same params as /reports) */
export async function GET(request) {
  return handle(async () => {
    const admin = await getAdmin();
    if (!admin) return Response.json({ success: false, message: 'Sign in first' }, { status: 401 });
    const sp = request.nextUrl.searchParams;
    const format = sp.get('format');
    if (!TYPES[format]) return Response.json({ success: false, message: 'format must be xlsx or pdf' }, { status: 400 });

    const params = reportParams((k) => sp.get(k));
    const spec = await buildReport(pool, params);
    const opts = await reportFilterOptions(pool);
    const subtitle = describeFilters(spec, {
      employee: opts.employees.find((e) => e.id === spec.filters.employeeId)?.name,
      department: opts.departments.find((d) => d.id === spec.filters.designationId)?.name,
    });
    const body = format === 'xlsx' ? await renderXlsx(spec, subtitle) : await renderPdf(spec, subtitle);
    await audit(pool, { ...admin, ip: await clientIp() }, 'report_export', {
      details: { report: spec.report, format, from: spec.period.from, to: spec.period.to, filters: spec.filters, rows: spec.rows.length },
    });

    const name = `${spec.report}_${spec.period.from}${spec.period.to !== spec.period.from ? `_${spec.period.to}` : ''}.${format}`;
    return new Response(body, {
      headers: {
        'Content-Type': TYPES[format],
        'Content-Disposition': `attachment; filename="${name}"`,
        'Cache-Control': 'no-store',
      },
    });
  });
}

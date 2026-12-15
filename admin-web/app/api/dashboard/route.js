import { NextResponse } from 'next/server';
import { dashboardOverview } from '@monitoring/core';
import { pool } from '@/lib/server';
import { dashboardParams } from '@/lib/dashboardParams';
import { getAdmin } from '@/lib/session';

export const dynamic = 'force-dynamic';

/**
 * GET /api/dashboard?period=today|week|month|custom&from=YYYY-MM-DD&to=YYYY-MM-DD&dept=<designation id>|none
 * The data behind the dashboard as JSON (times as ISO strings, durations in seconds). Signed-in admins only.
 */
export async function GET(request) {
  if (!(await getAdmin())) return NextResponse.json({ error: 'Sign in first' }, { status: 401 });
  const q = request.nextUrl.searchParams;
  const { tab, period, dept } = dashboardParams((k) => q.get(k) || '');
  const data = await dashboardOverview(pool, { period, dept });
  return NextResponse.json({ tab, ...data }, { headers: { 'Cache-Control': 'no-store' } });
}

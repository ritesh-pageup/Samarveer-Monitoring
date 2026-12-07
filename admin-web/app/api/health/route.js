import { pool } from '@/lib/server';

export const dynamic = 'force-dynamic';

// Load-balancer / container health check. No login (excluded in middleware.js), no details beyond ok/fail.
//   200 { status: 'ok' }        the server runs, the database answers and the monitoring schema exists
//   503 { status: 'unhealthy' } otherwise (the reason is logged on the server)
export async function GET() {
  try {
    const { rows } = await pool.query(`SELECT to_regclass('monitoring.schema_migrations') IS NOT NULL AS migrated`);
    if (!rows[0].migrated) throw new Error('monitoring schema missing: run npm run migrate');
    return Response.json({ status: 'ok' }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (err) {
    console.error('[health]', err.message);
    return Response.json({ status: 'unhealthy' }, { status: 503, headers: { 'Cache-Control': 'no-store' } });
  }
}

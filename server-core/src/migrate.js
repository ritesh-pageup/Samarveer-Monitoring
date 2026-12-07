import fs from 'node:fs';
import path from 'node:path';
import { withTransaction } from './db.js';

export { createPool } from './db.js';

/**
 * Applies <dir>/*.sql in name order, once each, to the EXISTING Samarveer database. Everything goes into
 * the dedicated "monitoring" schema; applied files are tracked in monitoring.schema_migrations (separate
 * from Samarveer's own pgmigrations table, which node-pg-migrate owns). Each file runs in its own
 * transaction. Returns the names applied.
 */
export async function runMigrations(pool, dir, { log = console.log } = {}) {
  const { rows } = await pool.query(`SELECT to_regclass('public.employees') AS t`);
  if (!rows[0].t) {
    throw new Error('public.employees not found: DATABASE_URL must point at the Samarveer database (run its migrations first).');
  }
  await pool.query(`CREATE SCHEMA IF NOT EXISTS monitoring;
    CREATE TABLE IF NOT EXISTS monitoring.schema_migrations (name TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`);
  const done = new Set((await pool.query('SELECT name FROM monitoring.schema_migrations')).rows.map((r) => r.name));
  const applied = [];
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.sql')).sort()) {
    if (done.has(f)) continue;
    await withTransaction(pool, async (db) => {
      await db.query(fs.readFileSync(path.join(dir, f), 'utf8'));
      await db.query('INSERT INTO monitoring.schema_migrations (name) VALUES ($1)', [f]);
    });
    log(`applied ${f}`);
    applied.push(f);
  }
  return applied;
}

/**
 * Read-only preview of runMigrations: what the database is, whether it looks like Samarveer, and which files
 * would run. Changes nothing.
 */
export async function planMigrations(pool, dir) {
  const { rows: [info] } = await pool.query(`SELECT current_database() AS database, current_user AS "user",
      split_part(version(), ' ', 2) AS version, ssl.ssl AS ssl,
      to_regclass('public.employees') IS NOT NULL AS has_employees,
      (SELECT count(*)::int FROM information_schema.tables WHERE table_schema = 'public') AS public_tables,
      EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = 'monitoring') AS has_schema,
      to_regclass('monitoring.schema_migrations') IS NOT NULL AS has_tracking,
      has_database_privilege(current_database(), 'CREATE') AS can_create_schema
    FROM pg_stat_ssl ssl WHERE ssl.pid = pg_backend_pid()`);
  const employees = info.has_employees ? (await pool.query('SELECT count(*)::int AS n FROM public.employees')).rows[0].n : 0;
  const done = info.has_tracking ? new Set((await pool.query('SELECT name FROM monitoring.schema_migrations')).rows.map((r) => r.name)) : new Set();
  const files = fs.readdirSync(dir).filter((x) => x.endsWith('.sql')).sort();
  const pending = files.filter((f) => !done.has(f)).map((f) => {
    const sql = fs.readFileSync(path.join(dir, f), 'utf8');
    const objects = [...sql.matchAll(/CREATE\s+(?:UNIQUE\s+)?(TABLE|INDEX|SCHEMA|VIEW|FUNCTION|TYPE)\s+(?:IF\s+NOT\s+EXISTS\s+)?([\w."]+)/gi)]
      .map((m) => `${m[1].toUpperCase()} ${m[2]}`);
    const alters = [...sql.matchAll(/ALTER\s+TABLE\s+(?:IF\s+EXISTS\s+)?([\w."]+)/gi)].map((m) => `ALTER ${m[1]}`);
    return { file: f, objects: [...objects, ...new Set(alters)] };
  });
  return { ...info, employees, applied: files.filter((f) => done.has(f)), pending };
}

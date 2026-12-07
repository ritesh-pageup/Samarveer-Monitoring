// Shared setup for the integration tests. They need a SCRATCH database whose name ends in "_test" (created
// on the same Postgres server if missing) because they drop and recreate tables: never the Samarveer DB.
// A minimal stand-in for Samarveer's employees/designations/branches is created there (fixtures/), then
// the real admin-web migrations are applied.
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import * as core from '../src/index.js';

export const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error('Set TEST_DATABASE_URL, e.g. postgresql://samarveer@127.0.0.1:5433/monitoring_test');
const dbName = new URL(url).pathname.slice(1);
if (!dbName.endsWith('_test')) throw new Error(`Refusing to run tests on "${dbName}": the database name must end in _test.`);

const migrationsDir = fileURLToPath(new URL('../../admin-web/db/migrations/', import.meta.url));

async function ensureDatabase() {
  const server = new URL(url);
  server.pathname = '/postgres';
  const admin = new pg.Client({ connectionString: server.toString() });
  await admin.connect();
  try {
    const exists = await admin.query('SELECT 1 FROM pg_database WHERE datname = $1', [dbName]);
    if (!exists.rowCount) await admin.query(`CREATE DATABASE "${dbName}"`);
  } finally {
    await admin.end();
  }
}

export async function setupDb() {
  await ensureDatabase();
  const admin = new pg.Pool({ connectionString: url });
  const pool = core.createPool({ DATABASE_URL: url });
  await admin.query('DROP SCHEMA IF EXISTS monitoring CASCADE; DROP TABLE IF EXISTS employees, designations, branches CASCADE');
  await admin.query(fs.readFileSync(new URL('./fixtures/samarveer_stub.sql', import.meta.url), 'utf8'));
  await core.runMigrations(pool, migrationsDir, { log: () => {} });
  assert0((await core.runMigrations(pool, migrationsDir, { log: () => {} })).length, 'a second migration run must be a no-op');
  const d = (await admin.query(`INSERT INTO designations (name) VALUES ('Accountant') RETURNING id`)).rows[0].id;
  const b = (await admin.query(`INSERT INTO branches (name) VALUES ('Raipur HO') RETURNING id`)).rows[0].id;
  const ins = (name, no, active = true) => admin.query(
    `INSERT INTO employees (name, employee_no, is_active, designation_id, branch_id) VALUES ($1,$2,$3,$4,$5) RETURNING id`,
    [name, no, active, d, b]).then((r) => r.rows[0].id);
  const employees = {
    empA: await ins('Asha Verma', 'EMP001'),
    empB: await ins('Ravi Kumar', 'EMP002'),
    inactive: await ins('Old Staff', 'EMP003', false),
  };
  return { admin, pool, ...employees };
}

function assert0(n, msg) {
  if (n !== 0) throw new Error(msg);
}

/** The database clock, in ms. Open sessions end at the DB's NOW(), so "N minutes ago" must use this clock
 *  (dev machines can have a WSL/Docker clock that drifts minutes away from the host). */
export async function dbNowMs(pool) {
  return (await pool.query('SELECT NOW() AS now')).rows[0].now.getTime();
}

/** Tests add activity dated in the past: date the PC's (installer) assignment before it, as in real use where an
 *  admin assigns the PC before the time that is counted for the employee. */
export async function assignedEarlier(pool, deviceId, days = 2) {
  await pool.query(
    `UPDATE monitoring.device_assignments SET valid_from = valid_from - make_interval(days => $2) WHERE device_id = $1`,
    [deviceId, days]
  );
}

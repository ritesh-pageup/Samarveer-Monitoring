// Applies the monitoring migrations (db/migrations/*.sql) to the existing Samarveer database named by
// DATABASE_URL. Only the "monitoring" schema is created/changed; Samarveer's tables are not touched (they are
// only referenced by foreign key, e.g. monitoring.device_assignments -> public.employees).
//
//   npm run migrate              local dev: DATABASE_URL from .env.local, applies at once
//   npm run migrate:check:prod   production: DATABASE_URL from .env.production.local, preview only (read-only)
//   npm run migrate:prod         production: preview, then applies only with --yes (the script passes it)
//
// Flags: --check (preview only, changes nothing), --yes (required to apply when NODE_ENV=production).
// The connection string is never printed.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
// Only the migration module (pg, no AWS SDK): the production image ships just that (see Dockerfile).
import { createPool, planMigrations, runMigrations } from '@monitoring/core/migrate';

const argv = process.argv.slice(2);
const checkOnly = argv.includes('--check');
const confirmed = argv.includes('--yes');
const production = process.env.NODE_ENV === 'production';

if (!process.env.DATABASE_URL) {
  console.error(`DATABASE_URL is not set (${production ? '.env.production.local' : '.env.local'} in admin-web): use the Samarveer backend's DATABASE_URL.`);
  process.exit(1);
}
const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'db', 'migrations');
const pool = createPool();
try {
  const plan = await planMigrations(pool, dir);
  console.log(`database : ${plan.database} (PostgreSQL ${plan.version}) as ${plan.user}, ssl ${plan.ssl ? 'on' : 'OFF'}`);
  console.log(`samarveer: public.employees ${plan.has_employees ? `found (${plan.employees} rows)` : 'NOT FOUND'}, ${plan.public_tables} tables in public`);
  console.log(`monitoring schema: ${plan.has_schema ? 'exists' : 'not created yet'}; applied ${plan.applied.length}, pending ${plan.pending.length}`);
  if (!plan.has_employees) throw new Error('public.employees not found: this is not the Samarveer database. Nothing was changed.');
  if (!plan.has_schema && !plan.can_create_schema) throw new Error(`${plan.user} may not create schemas in ${plan.database}. Nothing was changed.`);
  for (const p of plan.pending) {
    console.log(`  ${p.file}`);
    for (const o of p.objects) console.log(`      ${o}`);
  }
  if (!plan.pending.length) {
    console.log('monitoring schema is up to date');
  } else if (checkOnly) {
    console.log('preview only (--check): nothing was changed');
  } else if (production && !confirmed) {
    console.log('NODE_ENV=production: re-run with --yes to apply the migrations above');
    process.exitCode = 2;
  } else {
    const applied = await runMigrations(pool, dir);
    console.log(`monitoring schema: ${applied.length} migration(s) applied`);
  }
} catch (err) {
  console.error(err.message);
  process.exitCode = 1;
} finally {
  await pool.end();
}

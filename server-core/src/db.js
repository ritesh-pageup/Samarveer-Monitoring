import fs from 'node:fs';
import pg from 'pg';

/**
 * SSL options for the shared Samarveer PostgreSQL.
 * DB_SSL_MODE (or sslmode= in DATABASE_URL):
 *   disable              no TLS (local Docker only)
 *   require / no-verify  TLS without certificate checks - same as the Samarveer backend's config/db.js
 *   verify-full          TLS, certificate and host name checked against DB_SSL_CA (or the system CAs)
 * DB_SSL_CA: the CA bundle as PEM text, or a path to a .pem file (e.g. the AWS RDS global bundle).
 * Setting DB_SSL_CA alone implies verify-full.
 * The ssl parameters are taken out of the URL and applied here: pg 8.x would otherwise let sslmode=require in
 * the URL override these options (it treats require as verify-full).
 */
export function sslConfig(env = process.env) {
  let url;
  try { url = new URL(env.DATABASE_URL || ''); } catch { return { connectionString: env.DATABASE_URL || '', ssl: false }; }
  const fromUrl = (url.searchParams.get('sslmode') || (url.searchParams.get('ssl') === 'true' ? 'require' : '')).toLowerCase();
  for (const k of ['sslmode', 'ssl', 'sslrootcert', 'sslcert', 'sslkey', 'uselibpqcompat']) url.searchParams.delete(k);
  const connectionString = url.toString();
  const caSetting = (env.DB_SSL_CA || '').trim();
  let mode = (env.DB_SSL_MODE || fromUrl || (caSetting ? 'verify-full' : 'disable')).toLowerCase();
  if (mode === 'true') mode = 'require';
  if (mode === 'false' || mode === 'disable' || mode === 'allow' || mode === 'prefer') return { connectionString, ssl: false };
  if (mode === 'verify-full' || mode === 'verify-ca' || caSetting) {
    const ca = !caSetting ? undefined : caSetting.includes('-----BEGIN') ? caSetting.replace(/\\n/g, '\n') : fs.readFileSync(caSetting, 'utf8');
    return { connectionString, ssl: { rejectUnauthorized: true, ...(ca ? { ca } : {}) } };
  }
  return { connectionString, ssl: { rejectUnauthorized: false } }; // require / no-verify
}

/** Pool for the shared Samarveer PostgreSQL. */
export function createPool(env = process.env) {
  const { connectionString, ssl } = sslConfig(env);
  const pool = new pg.Pool({
    connectionString,
    ssl,
    max: Number(env.PG_POOL_MAX || 4),
    keepAlive: true,
    // A panel far from the database (e.g. a VPS in Europe, the DB in Mumbai) pays ~1 s of TLS + login per new
    // connection: keep idle ones for 5 min instead of reopening them, and give a slow connect 30 s.
    idleTimeoutMillis: Number(env.PG_IDLE_TIMEOUT_MS || 300000),
    connectionTimeoutMillis: Number(env.PG_CONNECT_TIMEOUT_MS || 30000),
  });
  pool.on('error', (err) => console.error('[monitoring] idle pg client error', err.message));
  return pool;
}

export async function withTransaction(pool, fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

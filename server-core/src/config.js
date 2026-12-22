import fs from 'node:fs';
import { liveProviderName, selfConfigProblem } from './liveProvider.js';

// Startup checks of the environment, so a misconfigured production server fails at boot with a clear
// message instead of on the first request. Values are never printed, only the variable names.
const PLACEHOLDER = /change-me|example\.com|123456789012|user:pass@/i;

function urlOk(v, { https = false } = {}) {
  try {
    const u = new URL(v);
    return https ? u.protocol === 'https:' : ['http:', 'https:'].includes(u.protocol);
  } catch {
    return false;
  }
}

/**
 * @param {'admin-web'|'consumer'} role
 * @returns {{ errors: string[], warnings: string[] }}
 */
export function checkEnv(role, env = process.env) {
  const errors = [];
  const warnings = [];
  const prod = env.NODE_ENV === 'production';
  const need = (name, why) => { if (!env[name]) errors.push(`${name} is not set${why ? ` (${why})` : ''}`); };
  const notPlaceholder = (name) => { if (env[name] && PLACEHOLDER.test(env[name])) errors.push(`${name} still has the example value from .env.example`); };

  need('DATABASE_URL', 'the Samarveer PostgreSQL');
  notPlaceholder('DATABASE_URL');
  if (env.DATABASE_URL && !/^postgres(ql)?:\/\//.test(env.DATABASE_URL)) errors.push('DATABASE_URL must start with postgresql://');
  if (prod && env.DATABASE_URL && !/(localhost|127\.0\.0\.1|::1)/.test(env.DATABASE_URL)) {
    const mode = (env.DB_SSL_MODE || '').toLowerCase();
    if (!mode && !/[?&](sslmode|ssl)=/.test(env.DATABASE_URL) && !env.DB_SSL_CA) warnings.push('DB_SSL_MODE is not set: the database connection is not encrypted (use require or verify-full)');
    if (mode === 'disable') warnings.push('DB_SSL_MODE=disable on a remote database: the connection is not encrypted');
  }
  if (env.DB_SSL_CA && !env.DB_SSL_CA.includes('-----BEGIN') && !fs.existsSync(env.DB_SSL_CA)) errors.push('DB_SSL_CA points to a file that does not exist');
  need('AWS_REGION');

  if (role === 'admin-web') {
    need('ENROLLMENT_KEY', 'installers send it to register devices');
    notPlaceholder('ENROLLMENT_KEY');
    if (prod && env.ENROLLMENT_KEY && env.ENROLLMENT_KEY.length < 24) errors.push('ENROLLMENT_KEY must be at least 24 characters');
    need('SESSION_SECRET', 'signs the admin session cookie');
    notPlaceholder('SESSION_SECRET');
    if (env.SESSION_SECRET && env.SESSION_SECRET.length < 32) errors.push('SESSION_SECRET must be at least 32 characters');
    need('SAMARVEER_API_URL', 'admin login is checked by the Samarveer backend');
    notPlaceholder('SAMARVEER_API_URL');
    if (env.SAMARVEER_API_URL && !urlOk(env.SAMARVEER_API_URL)) errors.push('SAMARVEER_API_URL is not a valid http(s) URL');
    else if (prod && env.SAMARVEER_API_URL && !urlOk(env.SAMARVEER_API_URL, { https: true }) && !/localhost|127\.0\.0\.1/.test(env.SAMARVEER_API_URL)) {
      warnings.push('SAMARVEER_API_URL is not https: admin passwords would cross the network unencrypted');
    }
    if (!env.SQS_QUEUE_URL && env.INGEST_MODE !== 'direct') errors.push('SQS_QUEUE_URL is not set (agent events have nowhere to go)');
    if (prod && env.INGEST_MODE === 'direct') warnings.push('INGEST_MODE=direct is meant for local development');
    if (prod && env.SESSION_COOKIE_SECURE === 'false') warnings.push('SESSION_COOKIE_SECURE=false: the session cookie is sent over plain http');
    if (env.SCREENSHOTS_ENABLED !== 'false' && !env.S3_BUCKET) warnings.push('S3_BUCKET is not set: screenshots are rejected');
    if (prod && env.KVS_AWS_PROFILE) warnings.push('KVS_AWS_PROFILE is set: in production use the server\'s IAM role instead');
    // Live view: a bad self-hosted setting only disables live view (see liveProvider.js), so it is a warning.
    if (env.LIVE_ENABLED !== 'false' && liveProviderName(env) === 'self') {
      const problem = selfConfigProblem(env);
      if (problem) warnings.push(`live view is off: ${problem}`);
      else if (prod && env.LIVE_SIGNALING_URL.startsWith('ws:')) warnings.push('LIVE_SIGNALING_URL is ws:// (unencrypted): use wss:// in production');
    }
  }

  if (role === 'consumer') {
    need('SQS_QUEUE_URL', 'the events queue to drain');
    notPlaceholder('SQS_QUEUE_URL');
    if (!env.S3_BUCKET) warnings.push('S3_BUCKET is not set: screenshots are not purged after 24 h');
  }

  if (prod) {
    for (const name of ['SQS_ENDPOINT', 'S3_ENDPOINT']) if (env[name]) warnings.push(`${name} is set (LocalStack?): remove it to use AWS`);
    if (env.AWS_ACCESS_KEY_ID === 'test' && !env.SQS_ENDPOINT && !env.S3_ENDPOINT) errors.push('AWS_ACCESS_KEY_ID=test is the LocalStack dummy key');
  }
  return { errors, warnings };
}

/** Log the result; in production exit on errors. Returns true when the server may start. */
export function assertEnv(role, env = process.env, log = console) {
  const { errors, warnings } = checkEnv(role, env);
  for (const w of warnings) log.warn(`[${role}] config warning: ${w}`);
  for (const e of errors) log.error(`[${role}] config error: ${e}`);
  if (errors.length && env.NODE_ENV === 'production') {
    log.error(`[${role}] refusing to start: fix the configuration errors above`);
    return false;
  }
  return true;
}

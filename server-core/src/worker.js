import pg from 'pg';
import { createPool, sslConfig } from './db.js';
import { createSqsClient, pollQueue } from './queue.js';
import { HEARTBEAT_SECONDS, OFFLINE_AFTER_SECONDS, sweepOfflineDevices } from './presence.js';
import { runRollups, touchOpenSessions } from './rollup.js';
import { createS3Client, purgeExpiredScreenshots } from './screenshots.js';
import { sweepLiveSessions } from './live.js';
import { sweepPreviews } from './livePreview.js';

/**
 * The background worker: drains the events queue into Postgres (the only writer of agent events), marks PCs
 * offline (every 10 s), rebuilds time-tracking totals (every 15 s), deletes screenshots at 24 h (every 5 min)
 * and closes stale live views.
 *
 * It runs either inside admin-web (started from instrumentation.js, one deployment) or as consumer/worker.js.
 * Only ONE copy may be active, however many processes start it: each one tries to take a Postgres advisory
 * lock on its own connection; the holder works, the others retry every 30 s and take over if the holder dies
 * (its connection drops, so Postgres releases the lock). A copy that cannot read the events queue (e.g. a local
 * `next start` against production without AWS access) gives the lock up and waits UNHEALTHY_RETRY_MS, so it can't
 * keep the healthy copy from writing events.
 *
 * Env: DATABASE_URL, DB_SSL_MODE/DB_SSL_CA, AWS_REGION, SQS_QUEUE_URL (optional: without it only the sweeps
 * run), S3_BUCKET (optional: without it no purge), SWEEP_INTERVAL_MS, ROLLUP_INTERVAL_MS, PURGE_INTERVAL_MS.
 * @returns {{ stop: () => Promise<void> }}
 */
export function startWorker({ env = process.env, log = console, name = 'worker' } = {}) {
  const LOCK_SQL = `SELECT pg_try_advisory_lock(hashtext('samarveer-monitoring-worker')) AS ok`;
  const RETRY_MS = 30000;
  const UNHEALTHY_RETRY_MS = Number(env.WORKER_UNHEALTHY_RETRY_MS || 300000);
  let stopped = false;
  let lockClient = null;
  let active = null; // { stop } while this process is the active worker
  let retryTimer = null;
  let checkTimer = null;

  const tryLead = async () => {
    retryTimer = null;
    if (stopped || active) return;
    const client = new pg.Client({ ...sslConfig(env), keepAlive: true, connectionTimeoutMillis: 10000 });
    client.on('error', (err) => lose(`lock connection lost (${err.message})`));
    try {
      await client.connect();
      const { rows } = await client.query(LOCK_SQL);
      if (!rows[0].ok) {
        await client.end().catch(() => {});
        retryTimer = setTimeout(tryLead, RETRY_MS);
        return;
      }
    } catch (err) {
      log.error(`[${name}] cannot reach the database for the worker lock: ${err.message}`);
      await client.end().catch(() => {});
      retryTimer = setTimeout(tryLead, RETRY_MS);
      return;
    }
    if (stopped) { await client.end().catch(() => {}); return; }
    lockClient = client;
    // A dead connection isn't always reported: ping it, so a half-open socket can't hide a lost lock.
    checkTimer = setInterval(() => { lockClient?.query('SELECT 1').catch((err) => lose(`lock check failed (${err.message})`)); }, RETRY_MS);
    log.log(`[${name}] this process is the active worker`);
    active = runLoops({ env, log, name, onUnhealthy: (why) => lose(why, UNHEALTHY_RETRY_MS) });
  };

  const lose = (why, retryMs = 5000) => {
    if (!lockClient) return;
    log.warn(`[${name}] ${why}: pausing the worker and retrying in ${Math.round(retryMs / 1000)} s`);
    clearInterval(checkTimer);
    const c = lockClient;
    lockClient = null;
    c.end().catch(() => {});
    const a = active;
    active = null;
    a?.stop().catch(() => {});
    if (!stopped && !retryTimer) retryTimer = setTimeout(tryLead, retryMs);
  };

  tryLead();

  return {
    async stop() {
      stopped = true;
      clearTimeout(retryTimer);
      clearInterval(checkTimer);
      const a = active;
      active = null;
      await a?.stop();
      const c = lockClient;
      lockClient = null;
      await c?.end().catch(() => {}); // releases the lock for another instance
    },
  };
}

/** The work itself, on its own small pool (so it never competes with web requests for connections). */
function runLoops({ env, log, name, onUnhealthy }) {
  const pool = createPool({ ...env, PG_POOL_MAX: env.WORKER_PG_POOL_MAX || '3' });
  const abort = new AbortController();
  const timers = [];
  const every = (ms, fn) => { const t = setInterval(fn, ms); timers.push(t); fn(); };
  const guarded = (label, fn) => {
    let running = false;
    return async () => {
      if (running || abort.signal.aborted) return;
      running = true;
      try { await fn(); } catch (err) { log.error(`[${label}] failed`, err.message); } finally { running = false; }
    };
  };

  // Offline sweeper + stale live views. Grace period after the worker starts: while the server was down (a deploy,
  // a restart, a failover) no heartbeat could arrive, so every PC looks silent at first. Give the agents one full
  // offline window + one heartbeat to report in before marking anyone offline (no false alerts on every deploy).
  const graceMs = Number(env.SWEEP_GRACE_MS ?? (OFFLINE_AFTER_SECONDS + HEARTBEAT_SECONDS) * 1000);
  const graceUntil = Date.now() + graceMs;
  if (graceMs > 0) log.log(`[${name}] offline checks start in ${Math.round(graceMs / 1000)} s (start-up grace)`);
  every(Number(env.SWEEP_INTERVAL_MS || 10000), guarded('sweeper', async () => {
    if (Date.now() < graceUntil) return;
    for (const a of await sweepOfflineDevices(pool)) log.warn(`[sweeper] ALERT ${a.message}`);
    const closed = await sweepLiveSessions(pool);
    if (closed) log.log(`[sweeper] closed ${closed} stale live session(s)`);
    const cards = await sweepPreviews(pool);
    if (cards.views || cards.noAgent) log.log(`[sweeper] card live view: closed ${cards.views} page(s), ${cards.noAgent} card(s) the PC never answered`);
  }));

  // Time tracking: changed sessions; once a minute also refresh open sessions so today's totals keep growing.
  let lastTouch = 0;
  every(Number(env.ROLLUP_INTERVAL_MS || 15000), guarded('rollup', async () => {
    if (Date.now() - lastTouch >= 60000) { await touchOpenSessions(pool); lastTouch = Date.now(); }
    let total = 0;
    for (let n, i = 0; i < 20 && (n = await runRollups(pool)) > 0; i += 1) total += n;
    if (total) log.log(`[rollup] rebuilt ${total} session(s)`);
  }));

  // Screenshot retention: hard 24 h cut-off (the S3 lifecycle rule alone is day-granular, up to ~48 h).
  const bucket = env.S3_BUCKET;
  if (bucket) {
    const s3 = createS3Client(env);
    every(Number(env.PURGE_INTERVAL_MS || 300000), guarded('purge', async () => {
      let total = 0;
      for (let n; (n = await purgeExpiredScreenshots(pool, s3, bucket)) > 0;) total += n;
      if (total) log.log(`[purge] deleted ${total} expired screenshots`);
    }));
  } else {
    log.warn('[purge] S3_BUCKET not set: screenshot retention purge is OFF');
  }

  // Events queue.
  let polling = Promise.resolve();
  if (env.SQS_QUEUE_URL) {
    log.log(`[${name}] polling the events queue`);
    // Any end of the loop other than stop() means events are no longer written: hand the lock over.
    // (Deferred: onUnhealthy -> lose() -> stop() awaits this same promise.)
    let told = false;
    const unhealthy = (why) => { if (told) return; told = true; setTimeout(() => onUnhealthy?.(why), 0); };
    polling = pollQueue({ sqs: createSqsClient(env), pool, queueUrl: env.SQS_QUEUE_URL, signal: abort.signal, log, onUnhealthy: unhealthy })
      .then(() => { if (!abort.signal.aborted) unhealthy('queue polling ended'); })
      .catch((err) => { log.error(`[${name}] queue polling stopped`, err.message); unhealthy(`queue polling stopped (${err.message})`); });
  } else {
    log.warn(`[${name}] SQS_QUEUE_URL not set: not polling the events queue`);
  }

  return {
    async stop() {
      abort.abort();
      timers.forEach(clearInterval);
      await polling;
      await pool.end().catch(() => {});
    },
  };
}

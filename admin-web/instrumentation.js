// Runs once when the Next.js server starts (https://nextjs.org/docs/app/guides/instrumentation):
// 1. check the configuration and refuse to start a production server that is missing required settings
//    (values are never logged, only variable names);
// 2. start the background worker in this process (RUN_WORKER, default on; never in a local `next start`): events queue -> Postgres, offline
//    sweeper, time rollup, 24 h screenshot purge, stale live views. A Postgres advisory lock keeps exactly one
//    active copy across all instances, so scaling admin-web out is safe. The app must keep running (no scale
//    to zero): set min replicas >= 1.
// The NEXT_RUNTIME test must wrap the imports directly so the edge bundle drops them.
export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    const { assertEnv } = await import('@monitoring/core/config');
    if (process.env.NEXT_PHASE === 'phase-production-build') return;
    if (!assertEnv('admin-web')) process.exit(1);

    // Settings changed in the panel (Settings page) override the env file: load now and every 20 s.
    if (!globalThis.__monSettings) {
      const [{ refreshSettings }, { pool }] = await Promise.all([import('@monitoring/core'), import('@/lib/server')]);
      await refreshSettings(pool, { force: true });
      globalThis.__monSettings = setInterval(() => { refreshSettings(pool, { force: true }).catch(() => {}); }, 20000);
      globalThis.__monSettings.unref?.();
    }

    // A production server outside the deployed image (`npm start` on a PC with .env.production.local) must not run
    // the worker: it would take the lock from the Azure app, and while it can't read the queue, or its PC sleeps,
    // no events are written for any PC. RUN_WORKER=always overrides this (e.g. a non-Docker host).
    const localProd = process.env.NODE_ENV === 'production' && !process.env.MONITORING_CONTAINER && process.env.RUN_WORKER !== 'always';
    if (localProd && process.env.RUN_WORKER !== 'false') {
      console.log('[admin-web] local production server: the background worker is off (it runs in the deployed app)');
    }
    if (process.env.RUN_WORKER !== 'false' && !localProd && !globalThis.__monWorker) {
      const { startWorker } = await import('@monitoring/core/worker');
      // Not awaited: the worker runs alongside the server, it must not delay start-up.
      globalThis.__monWorker = startWorker({ name: 'admin-web worker' });
      // Next.js handles SIGTERM/SIGINT itself (finishes requests, then exits); stop the worker alongside so the
      // queue long-poll ends and the lock is released at once. An unfinished message is simply redelivered.
      const stop = () => { const w = globalThis.__monWorker; globalThis.__monWorker = null; w?.stop().catch(() => {}); };
      process.once('SIGTERM', stop);
      process.once('SIGINT', stop);
    }
  }
}

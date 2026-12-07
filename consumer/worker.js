import 'dotenv/config';
// Standalone background worker (optional). By default admin-web runs the same worker in-process
// (RUN_WORKER, see admin-web/instrumentation.js), so a single deployment is enough. Use this when you
// want the worker in its own container; then set RUN_WORKER=false on admin-web, or leave it on: a
// Postgres advisory lock keeps exactly one copy active either way.
import { assertEnv, startWorker } from '@monitoring/core';

if (!assertEnv('consumer') || !process.env.DATABASE_URL || !process.env.SQS_QUEUE_URL) {
  console.error('DATABASE_URL and SQS_QUEUE_URL are required');
  process.exit(1);
}

const worker = startWorker({ name: 'consumer' });
let stopping = false;
const shutdown = async () => {
  if (stopping) return;
  stopping = true;
  console.log('[consumer] stopping');
  await worker.stop();
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

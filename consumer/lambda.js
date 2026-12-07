// Alternative to worker.js: an SQS-triggered Lambda (enable ReportBatchItemFailures on the trigger).
// The offline sweeper, screenshot purge and time-tracking rollup are NOT here: EventBridge schedules are 1-minute minimum, which would miss the
// "offline within a minute" target, so keep worker.js (or a small sweeper process) running for it.
import { createPool, handleQueueMessage } from '@monitoring/core';

const pool = createPool();

export const handler = async (event) => {
  const batchItemFailures = [];
  for (const record of event.Records || []) {
    try {
      await handleQueueMessage(pool, record.body);
    } catch (err) {
      console.error('message failed', record.messageId, err.message);
      batchItemFailures.push({ itemIdentifier: record.messageId });
    }
  }
  return { batchItemFailures };
};

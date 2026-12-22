import crypto from 'node:crypto';
import { DeleteMessageBatchCommand, ReceiveMessageCommand, SQSClient, SendMessageCommand } from '@aws-sdk/client-sqs';
import { applyEvents } from './events.js';

/**
 * SQS client. AWS credentials come from the server environment / IAM role, never from the agent.
 * SQS_ENDPOINT is only for local testing (LocalStack).
 */
export function createSqsClient(env = process.env) {
  return new SQSClient({
    region: env.AWS_REGION || 'ap-south-1',
    ...(env.SQS_ENDPOINT ? { endpoint: env.SQS_ENDPOINT } : {}),
  });
}

/**
 * Queue a validated batch for the consumer. One SQS message per agent request ({ deviceId, events });
 * a 100-event batch is ~30 KB, well under the 256 KB message limit. On a FIFO queue the device is the
 * message group (per-device ordering) and the dedup id is a hash of all event ids, so a retried request
 * that picked up extra events is not swallowed by FIFO dedup.
 */
export async function enqueueEvents(sqs, queueUrl, deviceId, events) {
  const fifo = queueUrl.endsWith('.fifo');
  await sqs.send(new SendMessageCommand({
    QueueUrl: queueUrl,
    MessageBody: JSON.stringify({ v: 1, deviceId, events }),
    ...(fifo ? { MessageGroupId: deviceId, MessageDeduplicationId: crypto.createHash('sha256').update(events.map((e) => e.eventId).join(',')).digest('hex') } : {}),
  }));
}

/** Process one SQS message body. Throws on failure so the message stays in the queue and is retried. */
export async function handleQueueMessage(pool, body) {
  const msg = JSON.parse(body);
  if (msg?.v !== 1 || !msg.deviceId || !Array.isArray(msg.events)) {
    console.warn('[consumer] dropping malformed message');
    return { inserted: 0, duplicates: 0, dropped: true };
  }
  try {
    return await applyEvents(pool, msg.deviceId, msg.events);
  } catch (err) {
    // Device deleted after the message was queued: retrying can never succeed, so drop it.
    if (err.code === '23503') {
      console.warn(`[consumer] dropping events for unknown device ${msg.deviceId}`);
      return { inserted: 0, duplicates: 0, dropped: true };
    }
    throw err;
  }
}

/**
 * Long-poll loop for the worker. Stops when signal is aborted.
 * onUnhealthy(reason) is called once when receiving has failed continuously for unhealthyAfterMs (e.g. no AWS
 * credentials or no access to the queue on this host): the worker then gives up its lock so a healthy copy
 * (the Azure app) takes over, instead of holding the lock while no events are written.
 */
export async function pollQueue({ sqs, pool, queueUrl, signal, log = console, onUnhealthy = null, unhealthyAfterMs = 120000 }) {
  let failingSince = null;
  while (!signal?.aborted) {
    let messages = [];
    try {
      const res = await sqs.send(new ReceiveMessageCommand({
        QueueUrl: queueUrl,
        MaxNumberOfMessages: 10,
        WaitTimeSeconds: 20,
        VisibilityTimeout: 60,
      }), { abortSignal: signal });
      messages = res.Messages || [];
      failingSince = null;
    } catch (err) {
      if (signal?.aborted) break;
      failingSince ??= Date.now();
      log.error('[consumer] receive failed', err.message);
      if (onUnhealthy && Date.now() - failingSince >= unhealthyAfterMs) {
        onUnhealthy(`cannot read the events queue for ${Math.round((Date.now() - failingSince) / 1000)} s (${err.message})`);
        return;
      }
      await new Promise((r) => setTimeout(r, 5000));
      continue;
    }

    const done = [];
    for (const m of messages) {
      try {
        const r = await handleQueueMessage(pool, m.Body);
        done.push({ Id: m.MessageId, ReceiptHandle: m.ReceiptHandle });
        if (r.inserted || r.duplicates) log.log(`[consumer] +${r.inserted} events (${r.duplicates} dup)`);
      } catch (err) {
        log.error('[consumer] message failed, will retry after visibility timeout', err.message);
      }
    }
    if (done.length) {
      // A failed delete must not end the loop: the messages come back after the visibility timeout and are
      // skipped as duplicates (events are deduped on their id).
      try {
        await sqs.send(new DeleteMessageBatchCommand({ QueueUrl: queueUrl, Entries: done }));
      } catch (err) {
        if (signal?.aborted) break;
        log.error('[consumer] delete failed, the messages will be redelivered (deduped)', err.message);
      }
    }
  }
}

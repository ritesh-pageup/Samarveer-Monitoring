// The worker must not hold the lock while it can't read the queue: pollQueue reports that and returns.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pollQueue } from '../src/queue.js';

const quiet = { log() {}, error() {}, warn() {} };

test('pollQueue: continuous receive failures -> onUnhealthy once, then the loop ends', async () => {
  let calls = 0;
  const sqs = { send: async () => { calls += 1; throw new Error('The security token included in the request is invalid'); } };
  const reasons = [];
  await pollQueue({ sqs, pool: null, queueUrl: 'q', signal: new AbortController().signal, log: quiet, onUnhealthy: (r) => reasons.push(r), unhealthyAfterMs: 0 });
  assert.equal(calls, 1);
  assert.equal(reasons.length, 1);
  assert.match(reasons[0], /cannot read the events queue .*security token/);
});

test('pollQueue: a success resets the failure clock; abort ends the loop without onUnhealthy', async () => {
  const ac = new AbortController();
  let n = 0;
  const sqs = { send: async () => { n += 1; if (n === 3) ac.abort(); if (n % 2) throw new Error('blip'); return { Messages: [] }; } };
  let unhealthy = false;
  // 1: fail, 2: ok (reset), 3: fail + abort -> ends. unhealthyAfterMs large enough that one blip never trips it.
  await pollQueue({ sqs, pool: null, queueUrl: 'q', signal: ac.signal, log: quiet, onUnhealthy: () => { unhealthy = true; }, unhealthyAfterMs: 60000 });
  assert.equal(unhealthy, false);
  assert.equal(n, 3);
});

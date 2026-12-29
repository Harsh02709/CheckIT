import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { budget, measure, summarize } from './performance.mjs';

test('p95 accepts an exact tie and rejects a one-microsecond excess', () => {
  const observations = ms => summarize(Array(20).fill(ms), 0);
  const baseline = observations(20);
  const result = (ms, limit) => budget(
    { baseline, candidate: observations(ms) }, { count: 20, maxP95IncreaseMs: limit },
  );
  assert.equal(result(20.1, 0.1).status, 'PASS');
  assert.equal(result(20.101, 0.1).status, 'FAIL');
  assert.equal(result(20.101, 0.1009).status, 'FAIL');
  assert.equal(result(20.001, 0).status, 'FAIL');
  assert.match(result(20.001, 0).message, /0\.001 ms/);
  assert.equal(result(19.999, 0).status, 'PASS');
});

test('the deadline allows the largest valid workload but cuts short slow requests', async t => {
  // Advance a controlled clock once per pair of responses, independent of host load.
  let clock = 0;
  let latency = 50;
  t.mock.method(performance, 'now', () => clock);
  const pending = [];
  function respond(_req, res) {
    pending.push(res);
    if (pending.length === 2) {
      clock += latency;
      for (const reply of pending.splice(0)) reply.end('ok');
    }
  }
  const origins = await Promise.all([0, 1].map(async () => {
    const server = createServer(respond);
    t.after(() => { server.close(); server.closeAllConnections(); });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    return 'http://127.0.0.1:' + server.address().port;
  }));
  const plan = {
    timeoutMs: 3000,
    performance: { path: '/', count: 120, rps: 20, maxP95IncreaseMs: 0 },
  };
  const metrics = await measure(plan, origins);
  for (const side of [metrics.baseline, metrics.candidate]) {
    assert.equal(side.count, plan.performance.count);
    assert.equal(side.errors, 0);
  }
  assert.equal(budget(metrics, plan.performance).status, 'PASS');

  latency = 1000;
  const slow = await measure(plan, origins);
  assert.equal(slow.baseline.count, 7);
  assert.equal(slow.candidate.count, 7);
  assert.equal(budget(slow, plan.performance).status, 'INCONCLUSIVE');
});

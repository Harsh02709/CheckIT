import { setTimeout as wait } from 'node:timers/promises';
import { request } from './transport.mjs';

export function summarize(samples, errors) {
  const sorted = [...samples].sort((a, b) => a - b);
  const count = samples.length;
  const percentile = p => sorted[Math.ceil(p * count) - 1];
  return {
    samples, count, errors, errorPercent: count ? 100 * errors / count : null,
    p50: count >= 2 ? percentile(.50) : null,
    p95: count >= 20 ? percentile(.95) : null,
    p99: count >= 100 ? percentile(.99) : null,
  };
}

async function sample(origin, config, timeout, bearer) {
  // Allow six seconds of pacing, a final three-second request and 500 ms of scheduling slack.
  const deadline = performance.now() + 9500;
  const samples = [];
  let errors = 0;
  while (samples.length < config.count) {
    const start = performance.now();
    const remaining = Math.floor(deadline - start);
    if (remaining < timeout) break;
    try {
      const response = await request(origin, config.path, timeout, bearer);
      if (response.status < 200 || response.status >= 300) errors++;
    } catch (error) {
      if (!['ECONNREFUSED', 'ECONNRESET', 'ABORT_ERR'].includes(error.code)) throw error;
      errors++;
    }
    samples.push(Number((performance.now() - start).toFixed(3)));
    const untilNext = 1000 / config.rps - (performance.now() - start);
    if (samples.length < config.count && untilNext > 0) await wait(Math.ceil(untilNext));
  }
  return summarize(samples, errors);
}

export function budget({ baseline, candidate }, config) {
  const maxErrors = config.maxErrorPercent ?? 0;
  let status, message;
  if ([baseline, candidate].some(m => m.p95 === null || m.count !== config.count)) {
    status = 'INCONCLUSIVE';
    message = 'Need a complete workload with at least 20 samples on each version';
  } else if (baseline.errorPercent > maxErrors) {
    status = 'INCONCLUSIVE';
    message = 'Baseline exceeded the error budget';
  } else if (candidate.errorPercent > maxErrors) {
    status = 'FAIL';
    message = `Candidate exceeded ${maxErrors}% error budget`;
  } else {
    // Samples have microsecond precision. Subtract integer units to keep exact budget ties.
    const delta = (Math.round(candidate.p95 * 1000) - Math.round(baseline.p95 * 1000)) / 1000;
    status = delta > config.maxP95IncreaseMs ? 'FAIL' : 'PASS';
    message = `p95 change ${delta.toFixed(3)} ms · budget +${config.maxP95IncreaseMs} ms`;
  }
  const summary = ({ count, errors, p95 }) => ({ count, errors, p95 });
  return {
    index: 0, category: 'performance', name: 'Latency and reliability', status, blocking: true, message,
    baseline: summary(baseline), candidate: summary(candidate),
  };
}

export async function measure(plan, origins, bearer) {
  const [baseline, candidate] = await Promise.all(origins.map(origin =>
    sample(origin, plan.performance, plan.timeoutMs ?? 1500, bearer)));
  return { baseline, candidate };
}

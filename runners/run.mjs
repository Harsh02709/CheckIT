import { readFile } from 'node:fs/promises';
import { parseValues } from './strict-json.mjs';
import { validatePlan } from './plan.mjs';
import { ingest, prepare, ready, jobCredential } from './transport.mjs';
import { functional, contracts } from './api.mjs';
import { measure, budget } from './performance.mjs';

const emit = event => process.stdout.write(JSON.stringify(event) + '\n');
const summarizeError = error => String(error.message ?? 'Runner failed')
  .split('\n')[0].replace(/[\x00-\x1f]/g, ' ').slice(0, 240);

async function stage(name, action) {
  const start = performance.now();
  const log = (status, message, evidence, outputDigests) => emit({
    stage: { name, status, durationMs: Math.round(performance.now() - start), message, evidence, outputDigests },
  });
  log('RUNNING', 'Started ' + name.toLowerCase());
  try {
    if (!action) {
      log('SKIPPED', 'Not applicable to this plan');
      return;
    }
    const { value, message, checks, metrics, outputDigests } = await action();
    if (checks) {
      const fails = checks.filter(c => c.status === 'FAIL');
      const inconclusive = checks.filter(c => c.status === 'INCONCLUSIVE');
      const status = fails.length ? 'FAIL' : inconclusive.length ? 'INCONCLUSIVE' : 'PASS';
      log(status, `${checks.length} check(s) · ${fails.length} failed · ${inconclusive.length} inconclusive`, { checks, metrics });
      return checks;
    }
    log('PASS', message, undefined, outputDigests);
    return value;
  } catch (error) {
    log('ERROR', summarizeError(error));
    throw error;
  }
}

async function run(servers) {
  const { job, inputs } = await stage('Ingestion', async () => {
    const job = parseValues(await readFile(process.argv[2], 'utf8'));
    const inputs = await ingest(job);
    return { value: { job, inputs }, message: inputs.description };
  });
  const plan = await stage('Configuration', async () => {
    const path = new URL(`../examples/${job.kind}-baseline/checkit.json`, import.meta.url);
    const config = Object.hasOwn(job, 'manifest') ? job.manifest : parseValues(await readFile(path));
    if (config?.build && (job.kind !== 'web' || !['zip', 'github'].includes(job.scenario))) {
      throw new Error('Build profiles require isolated website imports');
    }
    return { value: validatePlan(config, job.kind), message: 'Validated CheckIT manifest v1' };
  });
  if (plan.build === 'typescript') {
    await stage('Build', async () => {
      const outputDigests = {};
      for (const [i, side] of ['baseline', 'candidate'].entries()) {
        try {
          outputDigests[side] = await inputs.sources[i].buildTypeScript();
        } catch (error) {
          throw new Error(side + ' build failed. ' + error.message);
        }
      }
      const outputs = Object.entries(outputDigests).map(([side, hash]) => side + ' SHA-256 ' + hash);
      return { outputDigests, message: 'Stripped types from app.ts to app.js · ' + outputs.join(' · ') };
    });
  }
  const bearer = jobCredential(plan, Boolean(inputs.urls));
  const origins = await stage('Preparation', async () => ({
    value: await prepare(inputs, servers, bearer),
    message: inputs.urls ? 'Connected to isolated services' : 'Prepared two dependency-free loopback servers',
  }));
  await stage('Readiness', async () => {
    await Promise.all(origins.map(origin => ready(origin, plan, bearer)));
    return { message: bearer ? 'Both versions returned 2xx with job authentication' : 'Both versions returned 2xx' };
  });

  const checks = [];
  const add = async (name, action) => {
    const result = await stage(name, action && (async () => ({ checks: await action() })));
    if (result) checks.push(...result);
  };

  const api = plan.kind === 'api';
  await add('Functional', api && (() => functional(plan, origins, bearer)));
  const hasContract = api && (plan.openapi || plan.tests.some(t => t.required || t.optional));
  await add('Contract', hasContract && (() => contracts(plan, checks)));

  let browser;
  try {
    await add('Browser', !api && (async () => {
      const { BrowserSession } = await import('./browser.mjs');
      browser = new BrowserSession();
      return browser.journeys(plan, origins);
    }));
    await add('Accessibility', !api && (() => browser.accessibility()));
    await add('Visual', !api && (() => browser.visual(plan.maxChangedPercent)));
  } finally {
    await browser?.close();
  }

  let metrics;
  const performanceChecks = await stage('Performance', async () => {
    metrics = await measure(plan, origins, bearer);
    return { checks: [budget(metrics, plan.performance)], metrics };
  });
  checks.push(...performanceChecks);
  const result = await stage('Evidence', async () => {
    if (!checks.length || checks.some(c => !c.baseline || !c.candidate)) {
      throw new Error('Missing comparison evidence');
    }
    const value = { checks, metrics };
    const bytes = Buffer.byteLength(JSON.stringify(value));
    if (bytes > 7500000) throw new Error('Evidence exceeds report budget');
    return { value: { checkCount: checks.length }, message: `${checks.length} checks · ${bytes} bytes inline evidence` };
  });
  emit({ result });
}

const servers = [];
const deadline = setTimeout(() => {
  console.error('Runner exceeded 85 seconds');
  process.exit(1);
}, 85000);
try {
  await run(servers);
} catch (error) {
  console.error(summarizeError(error));
  process.exitCode = 1;
} finally {
  clearTimeout(deadline);
  for (const server of servers) {
    server.close();
    server.closeAllConnections();
  }
}

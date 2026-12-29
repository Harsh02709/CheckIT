import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { PNG } from 'pngjs';
import { checkDepth, validatePlan } from './plan.mjs';
import { ingest, prepare, request, ready, validateOrigins, jobCredential } from './transport.mjs';
import { comparison, contracts, functional } from './api.mjs';
import { budget, measure, summarize } from './performance.mjs';
import { chromium } from 'playwright';
import { BrowserSession, visual } from './browser.mjs';

async function manifest(kind) {
  return JSON.parse(await readFile(new URL(`../examples/${kind}-baseline/checkit.json`, import.meta.url)));
}

const api = await manifest('api');
const web = await manifest('web');

test('accepts both sample plans, rejects malformed rules, commands, unknown versions and excessive load', () => {
  for (const plan of [api, web]) assert.equal(validatePlan(plan, plan.kind), plan);
  for (const change of [
    { version: 2 }, { tests: [] }, { command: 'echo bad' }, { readyPath: '//external' },
    { readyPath: '/\\external' }, { readyPath: 'file:///etc' }, { timeoutMs: 0 },
    { performance: { ...api.performance, count: 100, rps: 4 } },
    { performance: { ...api.performance, rps: 30 } },
  ]) assert.throws(() => validatePlan({ ...api, ...change }, 'api'));
  assert.throws(() => validatePlan(web, 'api'));
  assert.throws(() => validatePlan({ ...web, viewports: [] }, 'web'));
  assert.throws(() => validatePlan({
    ...web, journey: { ...web.journey, steps: [{ selector: 'body', click: true }] },
  }, 'web'), /visible text/);
});

test('rejects unevaluated OpenAPI responses, remote references and unsupported assertions', () => {
  assert.throws(() => validatePlan({ ...api, tests: [api.tests[1]] }, 'api'), /corresponding test/);
  for (const shape of [{ $ref: 'https://offsite' }, { pattern: '.*' }, { items: { type: 'number' } }]) {
    const plan = structuredClone(api);
    Object.assign(plan.openapi.paths['/items/42'].get.responses[200].content['application/json'].schema, shape);
    assert.throws(() => validatePlan(plan, 'api'));
  }
});

test('adapter refuses arbitrary origins and unguarded website imports', async () => {
  const local = 'http://127.0.0.1:4321';
  for (const address of ['https://other', 'http://127.0.0.1:3/a', 'http://localhost:1', 'http://127.0.0.1:65536']) {
    assert.throws(() => validateOrigins([local, address]));
  }
  assert.throws(() => request(local, '//elsewhere', 100));
  await assert.rejects(ingest({ kind: 'web', scenario: 'zip', urls: [local, local] }), /sandboxed/);
  await assert.rejects(ingest({ kind: 'api', scenario: 'control', urls: [local, local] }));
});

test('GET does not follow redirects and enforces timeout and response limit', async t => {
  const server = createServer((req, res) => {
    if (req.url === '/redirect') res.writeHead(302, { location: '/large' }).end();
    if (req.url === '/large') res.end('x'.repeat(32769));
  });
  server.listen(0, '127.0.0.1');
  t.after(() => { server.close(); server.closeAllConnections(); });
  await once(server, 'listening');
  const origin = 'http://127.0.0.1:' + server.address().port;
  assert.equal((await request(origin, '/redirect', 1200)).status, 302);
  await assert.rejects(request(origin, '/large', 1200), /32 KiB/);
  await assert.rejects(request(origin, '/slow', 100), { name: 'AbortError' });
});

for (const scenario of ['control', 'regression']) {
  test('paired API requests, optional and required fields, OpenAPI and reliability · ' + scenario, async t => {
    const sources = await ingest({ kind: 'api', scenario });
    const servers = [];
    t.after(() => servers.forEach(s => s.close()));
    const origins = await prepare(sources, servers);
    await Promise.all(origins.map(origin => ready(origin, api)));
    const results = await functional(api, origins);
    const schemas = contracts(api, results);
    assert.equal(results.length, 2);
    assert.equal(schemas.length, 1);
    assert.equal(schemas[0].baseline.types['stock.reserved'], 'integer');
    assert.equal(schemas[0].candidate.openapi, true);
    for (const check of [...results, ...schemas]) {
      assert.equal(check.status, scenario === 'control' ? 'PASS' : 'FAIL');
    }
    const optional = structuredClone(api);
    optional.tests[0].optional = { missing: 'string' };
    assert.deepEqual(contracts(optional, results)[0].baseline.errors, []);
    const plan = { ...api, performance: { ...api.performance, count: 2 } };
    const metrics = await measure(plan, origins);
    assert.equal(metrics.baseline.count, 2);
    assert.equal(metrics.candidate.errors, 0);
    assert.equal(budget(metrics, plan.performance).status, 'INCONCLUSIVE');
  });
}

test('invalid UTF-8 cannot satisfy an exact JSON string assertion', async t => {
  const servers = [];
  t.after(() => servers.forEach(s => s.close()));
  const sources = [Buffer.from('"�"'), Buffer.from([34, 255, 34])].map(bytes => ({
    handler: (_, res) => res.writeHead(200, { 'content-type': 'application/json' }).end(bytes),
  }));
  const origins = await prepare({ sources }, servers);
  const plan = { tests: [{ name: 'Text', path: '/', status: 200, body: '�' }] };
  const [check] = await functional(plan, origins);
  assert.equal(check.status, 'FAIL');
  assert.deepEqual(check.candidate.errors, ['Expected UTF-8 JSON']);
  assert.equal(check.candidate.body, undefined);
  assert.equal(check.baseline.body, '�');
  assert.equal((await functional(plan, origins.toReversed()))[0].status, 'INCONCLUSIVE');
});

test('insufficient workload and broken baseline cannot pass', () => {
  const clean = { errors: [] };
  const broken = { errors: ['bad precondition'] };
  assert.equal(comparison('api', 'case', [broken, clean]).status, 'INCONCLUSIVE');
  const tiny = summarize([1], 0);
  assert.equal(tiny.p50, null);
  assert.equal(tiny.p95, null);
  assert.equal(tiny.p99, null);
  const baseline = summarize(Array.from({ length: 100 }, (_, i) => i + 1), 0);
  assert.deepEqual([baseline.p50, baseline.p95, baseline.p99], [50, 95, 99]);
  const slow = summarize(Array(100).fill(175), 0);
  const errors = summarize(Array(100).fill(8), 2);
  const limits = { count: 100, maxP95IncreaseMs: 10 };
  assert.equal(budget({ baseline, candidate: slow }, limits).status, 'FAIL');
  assert.equal(budget({ baseline, candidate: errors }, limits).status, 'FAIL');
  assert.equal(budget({ baseline: errors, candidate: baseline }, limits).status, 'INCONCLUSIVE');
  assert.equal(budget({ baseline, candidate: baseline }, limits).status, 'PASS');
});

test('visual comparison is advisory and rejects missing screenshots', () => {
  const image = n => {
    const png = new PNG({ width: n, height: 2 });
    png.data.fill(255);
    return { screenshot: PNG.sync.write(png) };
  };
  const before = image(2);
  const after = image(2);
  const data = PNG.sync.read(after.screenshot);
  data.data.fill(0, 0, 3);
  after.screenshot = PNG.sync.write(data);
  const finding = visual({ title: 'contrast', sides: [before, after] }, 0);
  assert.equal(finding.changedPixels, 1);
  assert.equal(finding.status, 'FAIL');
  assert.equal(finding.blocking, false);
  assert.throws(() => visual({ title: 'missing', sides: [before, {}] }, 0));
  assert.throws(() => visual({ title: 'different', sides: [before, image(3)] }, 0));
});

test('unavailable browser raises an error, produces no evidence and cleans up', async () => {
  const session = new BrowserSession({
    launch: options => chromium.launch({ ...options, executablePath: '/nonexistent/checkit-browser' }),
  });
  try {
    await assert.rejects(session.journeys(web, []), /Chromium failed to launch/);
    assert.deepEqual(session.views, []);
  } finally {
    await session.close();
  }
  await assert.rejects(readFile(session.temp), { code: 'ENOENT' });
});

test('job bearer is fresh, protects both origins and never appears in observations', async t => {
  const plan = validatePlan({ ...api, authentication: 'job-bearer' }, 'api');
  assert.throws(() => validatePlan({ ...api, authentication: 'text' }, 'api'));
  assert.throws(() => validatePlan({ ...web, authentication: 'job-bearer' }, 'web'));
  const bearer = jobCredential(plan, false);
  assert.notEqual(jobCredential(plan, false), bearer);
  const inputs = await ingest({ kind: 'api', scenario: 'control' });
  const servers = [];
  t.after(() => servers.forEach(s => { s.close(); s.closeAllConnections(); }));
  const origins = await prepare(inputs, servers, bearer);
  for (const origin of origins) {
    assert.equal((await request(origin, '/health', 1200)).status, 401);
    await ready(origin, plan, bearer);
  }
  const results = await functional(plan, origins, bearer);
  assert(results.every(check => check.status === 'PASS'));
  assert(!JSON.stringify(results).includes(bearer));
  const metrics = await measure({ ...plan, performance: { ...plan.performance, count: 2 } }, origins, bearer);
  assert.equal(metrics.baseline.errors + metrics.candidate.errors, 0);
});

test('a reflected bearer is not recorded in a report', async t => {
  const server = createServer((req, res) => res.end(req.headers.authorization));
  server.listen(0, '127.0.0.1');
  t.after(() => { server.close(); server.closeAllConnections(); });
  await once(server, 'listening');
  const origin = 'http://127.0.0.1:' + server.address().port;
  const bearer = jobCredential({ authentication: 'job-bearer' }, false);
  await assert.rejects(request(origin, '/', 1200, bearer), /Evidence discarded/);
});

test('rejects lossy JSON IDs and numeric overflow in plans and API observations', () => {
  assert.throws(() => checkDepth(JSON.parse('{"id":9007199254740993}')), /Unsafe JSON/);
  assert.throws(() => checkDepth(JSON.parse('{"count":1e500}')), /Unsafe JSON/);
  assert.doesNotThrow(() => checkDepth({ id: '9007199254740993' }));
  const plan = structuredClone(api);
  plan.tests[0].fields.id = Number.MAX_SAFE_INTEGER + 1;
  assert.throws(() => validatePlan(plan, 'api'), /Unsafe JSON/);
});

test('array paths select actual JSON indices, never JavaScript properties', async t => {
  const server = createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ data: ['a', 'b'] }));
  });
  server.listen(0, '127.0.0.1');
  t.after(() => { server.close(); server.closeAllConnections(); });
  await once(server, 'listening');
  const origin = 'http://127.0.0.1:' + server.address().port;
  const testCase = { name: 'Items', path: '/', status: 200, fields: { 'data.1': 'b' } };
  const plan = { ...api, tests: [testCase] };
  const checks = await functional(plan, [origin, origin]);
  assert.equal(checks[0].status, 'PASS');
  assert.equal(checks[0].baseline.jsonContentType, true);
  testCase.fields = { 'data.length': 2 };
  testCase.required = { 'data.length': 'integer' };
  assert.equal((await functional(plan, [origin, origin]))[0].status, 'INCONCLUSIVE');
  assert.equal(contracts(plan, checks)[0].status, 'INCONCLUSIVE');
});

test('build profiles only allow the named website transform', () => {
  assert.doesNotThrow(() => validatePlan({ ...web, build: 'typescript' }, 'web'));
  for (const build of [false, 'npm run build', ['node'], {command:'build'}]) {
    assert.throws(() => validatePlan({ ...web, build }, 'web'));
  }
  assert.throws(() => validatePlan({ ...api, build: 'typescript' }, 'api'));
});

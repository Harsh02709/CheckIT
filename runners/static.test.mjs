import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, symlink, truncate, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { staticSite } from './static.mjs';
import { ingest, prepare, ready } from './transport.mjs';
import { BrowserSession } from './browser.mjs';

const fixture = side => fileURLToPath(new URL(`../examples/web-${side}/`, import.meta.url));
const plan = JSON.parse(await readFile(join(fixture('baseline'), 'checkit.json')));

async function directory(t) {
  const dir = await mkdtemp(join(tmpdir(), 'checkit-assets-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

function serve(t, sources) {
  const servers = [];
  t.after(() => servers.forEach(server => {
    server.close();
    server.closeAllConnections();
  }));
  return prepare({ sources }, servers);
}

test('web uploads require the exact isolation signal, a plan and no external origins', async t => {
  const previous = process.env.CHECKIT_ISOLATED_WEB;
  t.after(() => {
    if (previous === undefined) delete process.env.CHECKIT_ISOLATED_WEB;
    else process.env.CHECKIT_ISOLATED_WEB = previous;
  });
  const job = { kind: 'web', manifest: plan, CHECKIT_ISOLATED_WEB: '1' };
  for (const scenario of ['zip', 'github']) {
    delete process.env.CHECKIT_ISOLATED_WEB;
    await assert.rejects(ingest({ ...job, scenario }), /sandboxed browser/);
    process.env.CHECKIT_ISOLATED_WEB = 'true';
    await assert.rejects(ingest({ ...job, scenario }), /sandboxed browser/);
    process.env.CHECKIT_ISOLATED_WEB = '1';
    await assert.rejects(ingest({ ...job, scenario, urls: [] }), /sandboxed browser/);
    await assert.rejects(ingest({ kind: 'web', scenario }), /manifest/);
  }
});

test('assets are immutable, allowlisted and served only by exact static route', async t => {
  const root = await directory(t);
  for (const name of ['index.html', 'style sheet.css', 'app.js', 'README.md', '.test.txt']) {
    await writeFile(join(root, name), name);
  }
  const [origin] = await serve(t, [await staticSite(root)]);
  await writeFile(join(root, 'index.html'), 'replaced after preparation');
  const result = await fetch(origin + '/');
  assert.equal(await result.text(), 'index.html');
  assert.match(result.headers.get('content-security-policy'), /default-src 'self'/);
  assert.equal(result.headers.get('cross-origin-resource-policy'), 'same-origin');
  const stylesheet = await fetch(origin + '/style%20sheet.css?v=2');
  assert.match(stylesheet.headers.get('content-type'), /text\/css/);
  assert.equal(await stylesheet.text(), 'style sheet.css');
  const head = await fetch(origin + '/app.js', { method: 'HEAD' });
  assert.equal(head.status, 200);
  assert.equal(await head.text(), '');
  assert.equal((await fetch(origin, { method: 'POST' })).status, 405);
  assert.equal((await fetch(origin + '/%tt')).status, 400);
  for (const path of ['/README.md', '/.test.txt', '/missing/', '/..%2findex.html', '//index.html']) {
    assert.equal((await fetch(origin + path)).status, 404);
  }
});

test('static mounts require index.html and reject links and oversized content', async t => {
  const root = await directory(t);
  await assert.rejects(staticSite(root), /index.html/);
  await writeFile(join(root, 'index.html'), '');
  await symlink('index.html', join(root, 'alias.html'));
  await assert.rejects(staticSite(root), /regular/);
  const large = await directory(t);
  await writeFile(join(large, 'index.html'), '');
  await truncate(join(large, 'index.html'), 16 * 1024 * 1024 + 1);
  await assert.rejects(staticSite(large), /16 MiB/);
});

test('paired Playwright journeys on the checked-in static sites preserve evidence', async t => {
  const sources = await Promise.all(['baseline', 'candidate'].map(side => staticSite(fixture(side))));
  const origins = await serve(t, sources);
  await Promise.all(origins.map(origin => ready(origin, plan)));
  const browser = new BrowserSession();
  t.after(() => browser.close());
  const journeys = await browser.journeys(plan, origins);
  const audits = await browser.accessibility();
  const screenshots = browser.visual(plan.maxChangedPercent);
  assert.equal(journeys.length, 2);
  for (const [i, check] of journeys.entries()) {
    assert.deepEqual(check.baseline.errors, []);
    assert.deepEqual(check.candidate.errors, ['Unexpected text at #receipt']);
    assert.equal(check.status, 'FAIL');
    assert.equal(audits[i].status, 'FAIL');
    assert(audits[i].candidate.errors.includes('color-contrast'));
    assert.equal(screenshots[i].status, 'FAIL');
    assert.equal(screenshots[i].blocking, false);
    for (const side of ['baseline', 'candidate']) {
      assert.match(check.traces[side], /^data:application\/zip;base64,UEs/);
      assert.match(screenshots[i][side], /^data:image\/png;base64,iVBOR/);
    }
  }
});

test('the browser records blocked off-origin requests and bounds console diagnostics', async t => {
  let hits = 0;
  const [other] = await serve(t, [{ handler: (_, res) => { hits++; res.end(); } }]);
  const baseline = await staticSite(fixture('baseline'));
  // Deliberately omit CSP on this trusted test page to exercise Playwright routing separately.
  const candidate = {
    handler: (_, res) => res.end(`<!doctype html><h1>Find your next train</h1>
      <img src="${other}/fixture.png" alt="">
      <script>window.onload = () => { for (let i = 0; i < 50; i++) console.error('No asset'); };</script>`),
  };
  const origins = await serve(t, [baseline, candidate]);
  const browser = new BrowserSession();
  t.after(() => browser.close());
  const [check] = await browser.journeys({
    ...plan, viewports: [plan.viewports[0]],
    journey: { ...plan.journey, steps: [plan.journey.steps[0]] },
  }, origins);
  assert.equal(hits, 0);
  assert.deepEqual(check.baseline.errors, []);
  assert.equal(check.status, 'FAIL');
  assert(check.candidate.errors.includes('Blocked cross-origin request'));
  assert(check.candidate.errors.includes('Additional browser diagnostics omitted'));
  assert.equal(check.candidate.errors.length, 21);
});

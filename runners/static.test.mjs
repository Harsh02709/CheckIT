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

// These are local, reviewed fixtures. Imported projects only reach this code
// through the offline browser container after its isolation checks.
test('TypeScript output is in memory and never replaces supplied JavaScript', async t => {
  const root = await directory(t);
  await writeFile(join(root, 'index.html'), '<h1>Site</h1>');
  const site = await staticSite(root);
  await assert.rejects(site.buildTypeScript(), /requires app.ts/);
  const file = join(root, 'app.ts');
  await writeFile(file, Buffer.alloc(128 * 1024 + 1));
  await assert.rejects(site.buildTypeScript(), /128 KiB/);
  await writeFile(file, 'const broken: = 2;');
  await assert.rejects(site.buildTypeScript(), /Cannot transform/);
  await writeFile(file, Buffer.from([0xff]));
  await assert.rejects(site.buildTypeScript(), /UTF-8/);
  await writeFile(file, 'enum Price { Standard = 24 }');
  await assert.rejects(site.buildTypeScript(), /erasable TypeScript/);
  await writeFile(file, 'type Price = number;');
  await assert.rejects(site.buildTypeScript(), /nonempty/);
  await writeFile(file, 'const price: number = 24;');
  await writeFile(join(root, 'app.js'), 'const price = 10;');
  await assert.rejects((await staticSite(root)).buildTypeScript(), /Remove app.js/);
  const digest = await site.buildTypeScript();
  assert.match(digest, /^[a-f0-9]{64}$/);
  const [origin] = await serve(t, [site]);
  const response = await fetch(origin + '/app.js');
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type'), /javascript/);
  assert.match(await response.text(), /const price\s*= 24/);
  assert.equal((await fetch(origin + '/app.ts')).status, 404);
  assert.equal(await readFile(join(root, 'app.js'), 'utf8'), 'const price = 10;');
});

test('compiled module drives the reviewed rental journey in Chromium', async t => {
  const root = fileURLToPath(new URL('../examples/typed-site/', import.meta.url));
  const typed = JSON.parse(await readFile(join(root, 'checkit.json'), 'utf8'));
  const pair = await Promise.all([staticSite(root), staticSite(root)]);
  const digests = await Promise.all(pair.map(site => site.buildTypeScript()));
  assert.equal(digests[0], digests[1]);
  const origins = await serve(t, pair);
  const session = new BrowserSession();
  t.after(() => session.close());
  const [behavior] = await session.journeys(typed, origins);
  for (const side of [behavior.baseline, behavior.candidate]) {
    assert.deepEqual(side.errors, []);
    assert.equal(side.compiledScriptLoaded, true);
    assert.equal(side.executedSha256, digests[0]);
    assert.equal(side.steps.at(-1).actual, '2 kayaks · $48 total');
  }
  const [audit] = await session.accessibility();
  assert.deepEqual(audit.baseline.errors, []);
  assert.equal(audit.status, 'PASS');
  assert.equal(session.visual(typed.maxChangedPercent)[0].changedPixels, 0);
});

test('a script preload alone cannot pass an otherwise identical journey', async t => {
  const sites = [];
  for (const tag of ['<script type="module" src="/app.js?v=2#entry"></script>', '<link rel="modulepreload" href="/app.js">']) {
    const root = await directory(t);
    await writeFile(join(root, 'index.html'), '<!doctype html>' + tag + '<h1>Welcome</h1>');
    await writeFile(join(root, 'app.ts'), 'document.title = "Example" as string;');
    const site = await staticSite(root);
    await site.buildTypeScript();
    sites.push(site);
  }
  const origins = await serve(t, sites);
  const session = new BrowserSession();
  t.after(() => session.close());
  const [result] = await session.journeys({
    ...plan, build: 'typescript', viewports: [plan.viewports[0]],
    journey: { name: 'Heading', path: '/', steps: [{ selector: 'h1', text: 'Welcome' }] },
  }, origins);
  assert.deepEqual(result.baseline.errors, []);
  assert.equal(result.candidate.compiledScriptLoaded, true);
  assert.equal(result.candidate.executedSha256, undefined);
  assert.deepEqual(result.candidate.errors, ['Journey did not execute the compiled /app.js script']);
  assert.equal(result.status, 'FAIL');
});

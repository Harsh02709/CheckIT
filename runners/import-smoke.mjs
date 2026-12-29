// From the repository root after building, use "node runners/import-smoke.mjs disabled".
// On a trusted checkout with the corresponding pinned image and Docker limits,
// run "node runners/import-smoke.mjs api" or "node runners/import-smoke.mjs web".
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { setTimeout as wait } from 'node:timers/promises';
import { zipSync } from 'fflate';
import { chromium } from 'playwright';

const mode = process.argv[2];
assert(['api', 'web', 'disabled'].includes(mode) && process.argv.length === 3,
  'Usage: node runners/import-smoke.mjs api|web|disabled');
const flags = {api: ['--trusted-imports'], web: ['--trusted-web-imports'], disabled: []};
const port = 3013;
const url = 'http://127.0.0.1:' + port;

async function upload(page, kind) {
  const project = 'ZIP comparison ' + kind;
  const entry = kind === 'api' ? 'server.mjs' : 'index.html';
  const digests = [];
  await page.getByRole('button', {name: /^ZIP archives/}).click();
  await page.getByLabel('Project name').fill(project);
  for (const side of ['baseline', 'candidate']) {
    const source = await readFile(`examples/${kind}-${side}/${entry}`);
    const buffer = Buffer.from(zipSync({[entry]: source}));
    digests.push(side + ' SHA-256 ' + createHash('sha256').update(buffer).digest('hex'));
    await page.getByLabel(side + ' ZIP').setInputFiles({
      name: side + '.zip', mimeType: 'application/zip', buffer
    });
  }
  await page.getByRole('button', {name: 'Configure tests'}).click();
  for (const side of ['baseline', 'candidate']) {
    assert((await page.locator('.source-review').textContent()).includes(side + '.zip'));
  }
  await page.getByRole('checkbox', {name: /I reviewed both sources/}).check();
  await page.getByRole('button', {name: 'Back'}).click();
  for (const side of ['baseline', 'candidate']) {
    const file = page.getByLabel(side + ' ZIP');
    assert.equal(await file.evaluate(input => input.files[0]?.name), side+'.zip');
  }
  await page.getByRole('button', {name: 'Configure tests'}).click();
  await page.getByRole('button', {name: 'Edit test details'}).click();
  const build = page.getByRole('checkbox', {name: /Build app.ts/});
  if (kind === 'web') {
    await build.check();
    await page.getByRole('button', {name: 'JSON plan'}).click();
    const raw = page.getByRole('textbox', {name: 'checkit.json'});
    assert.equal(JSON.parse(await raw.inputValue()).build, 'typescript');
    await page.getByRole('button', {name: 'Form', exact: true}).click();
    await build.uncheck();
  } else assert.equal(await build.count(), 0);
  await page.getByRole('button', {name: 'Hide test details'}).click();
  const consent = page.getByRole('checkbox', {name: /I reviewed both sources/});
  assert(await consent.evaluate(input => input.validity.valueMissing));
  await consent.check();
  const [response] = await Promise.all([
    page.waitForResponse(r => r.url() === url + '/api/runs' && r.request().method() === 'POST'),
    page.getByRole('button', {name: 'Launch validation'}).click()
  ]);
  assert.equal(response.status(), 202);
  assert.match(response.request().headers()['content-type'], /^multipart\/form-data; boundary=/);
  const {id} = await response.json();
  await page.getByRole('heading', {name: /Release readiness/}).waitFor({timeout: 210_000});
  await page.getByRole('link', {name: 'Report', exact: true}).click();
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', {name: 'JSON', exact: true}).click()
  ]);
  const run = JSON.parse(await readFile(await download.path(), 'utf8'));
  assert.equal(run.id, id);
  assert.equal(run.project, project);
  assert.equal(run.kind, kind);
  assert.equal(run.scenario, 'zip');
  const stages = new Map(run.stages.map(stage => [stage.name, stage]));
  for (const name of ['Import configuration', 'Source intake', 'Archive extraction', 'Isolated startup']) {
    assert.equal(stages.get(name)?.status, 'PASS', name);
  }
  await page.locator('.sources summary').click();
  const sourceDetails = await page.locator('.sources').textContent();
  for (const digest of digests) {
    const [side, , hash] = digest.split(' ');
    assert(stages.get('Source intake').message.includes(digest));
    assert.equal(stages.get('Source intake').archiveDigests[side],hash);
    assert(sourceDetails.includes(hash));
  }
  // These reviewed pairs intentionally regress. A failed import cannot satisfy this check.
  assert.equal(run.status, 'FAIL');
  if (kind === 'api') {
    const item = run.checks.find(c => c.category === 'api' && c.name === 'Read inventory');
    assert.equal(item.status, 'FAIL');
    assert.equal(item.baseline.body.id, 42);
    assert.equal(item.candidate.body.id, '42');
  } else {
    const journeys = run.checks.filter(c => c.category === 'browser');
    assert.equal(journeys.length, 2);
    for (const check of journeys) {
      assert.equal(check.status, 'FAIL');
      assert.deepEqual(check.baseline.errors, []);
      assert.deepEqual(check.candidate.errors, ['Unexpected text at #receipt']);
    }
  }
}

const state = await mkdtemp('build/import-');
const server = spawn('./build/checkit', ['serve', '--port', String(port), '--state', state, ...flags[mode]]);
server.stderr.pipe(process.stderr);
let browser;
try {
  await once(server, 'spawn');
  const deadline = Date.now() + 25_000;
  while (!await fetch(url + '/api/health').then(r => r.ok).catch(() => false)) {
    assert.equal(server.exitCode, null, 'Controller stopped during startup');
    assert(Date.now() < deadline, 'Timed out waiting for a healthy controller');
    await wait(100);
  }
  const executablePath = existsSync(chromium.executablePath()) ? undefined : '/usr/bin/chromium';
  browser = await chromium.launch({executablePath});
  const page = await browser.newPage();
  await page.goto(url + '/#/new');
  await page.getByText('Connected', {exact: true}).waitFor();
  for (const [kind, name] of [['api', 'HTTP API'], ['web', 'Website']]) {
    await page.getByRole('button', {name, exact: true}).click();
    for (const source of [/^ZIP archives/, /^GitHub refs/]) {
      assert.equal(await page.getByRole('button', {name: source}).isEnabled(), kind === mode,
        `Unexpected ${kind} import availability. Check controller diagnostics and Docker limits.`);
    }
    if (kind === mode) {
      await upload(page, kind);
      assert.deepEqual(await readdir(state + '/jobs'), []);
      break;
    }
    assert.equal(await page.locator('input[type=file]').count(), 0);
  }
  console.log(mode === 'disabled' ? 'Dashboard imports disabled by default.' :
    `Dashboard ${mode} ZIP upload, isolation and regression evidence passed.`);
} finally {
  server.kill();
  if (server.pid && server.exitCode === null && server.signalCode === null) await once(server, 'exit');
  await browser?.close();
  await rm(state, {recursive: true, force: true});
}

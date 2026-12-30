// Exercise both builds from the repository root. Use disposable state for writes.
import { checkApiPlan } from './api-plan-smoke.mjs';
import { checkWebsitePlan } from './website-plan-smoke.mjs';
import { checkHistory } from './history-smoke.mjs';
import { checkTour } from './tour-smoke.mjs';
import { checkVisual } from './visual-smoke.mjs';
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { once } from 'node:events';
import { setTimeout as wait } from 'node:timers/promises';
import assert from 'node:assert/strict';

async function checkIdentity(container) {
  const link=container.getByRole('link', {name: '@Harsh02709', exact: true});
  await link.waitFor({timeout: 5000});
  assert.equal(await link.getAttribute('href'), 'https://github.com/Harsh02709');
  assert.match(await container.innerText(), /CheckIT\s+by Harsh Khatri/);
}

async function checkLoading(browser, url) {
  // Observe the actual initial HTML before React replaces it.
  const page=await browser.newPage({viewport:{width:360, height:800}});
  let resume;
  const gate = new Promise(resolve => { resume=resolve; });
  await page.route('**/index.js', async route => {
    await gate;
    await route.continue();
  });
  try {
    await page.goto(url, {waitUntil:'commit'});
    await checkIdentity(page.locator('#root>.loading-brand'));
  } finally {
    resume();
  }
  await checkIdentity(page.locator('.landing .identity'));
  await page.close();
}

async function checkStorageFallback(browser, url) {
  for (const mode of ['blocked', 'full']) {
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.addInitScript(mode => {
      if (mode === 'blocked') {
        Object.defineProperty(window, 'localStorage', {
          get() { throw new DOMException('Storage disabled', 'SecurityError'); }
        });
      } else {
        Storage.prototype.setItem = () => { throw new DOMException('Storage full', 'QuotaExceededError'); };
      }
    }, mode);
    await page.goto(url);
    await page.getByRole('link', {name: 'View live demo'}).click({timeout: 5000});
    await page.locator('.runs tbody tr').nth(3).waitFor();
    await page.getByRole('button', {name: 'Change theme'}).click();
    await page.locator('html[data-theme="light"]').waitFor();
    await page.getByRole('link', {name: 'Settings'}).click();
    await page.getByText(/theme changes last until reload/i).waitFor();
    assert.deepEqual(errors, []);
    await page.close();
  }
}

const capture = process.argv.includes('--capture');
const live = process.argv.includes('--live');
const port = live ? 3011 : 3012;
const url = 'http://127.0.0.1:' + port + (live ? '/' : '/CheckIT/');
const state = await mkdtemp('build/test-');
const server = live
  ? spawn('./build/checkit', ['serve', '--port', String(port), '--state', state])
  : spawn('python3', ['-m', 'http.server', String(port), '--bind', '127.0.0.1', '--directory', 'build/pages']);
server.stderr.pipe(process.stderr);
let browser;
try {
  for(let i=0; i<60; ++i){
    if(server.exitCode!==null) throw Error('Could not launch test server');
    if(await fetch(url).then(r=>r.ok).catch(()=>false)) break;
    await wait(100);
  }
  const executablePath = existsSync(chromium.executablePath()) ? undefined : '/usr/bin/chromium';
  browser = await chromium.launch({executablePath});
  const page = await browser.newPage({viewport: {width:1440,height:960}, timezoneId:'UTC', locale:'en-US'});
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.on('response',r=>{if (r.status()>=400)errors.push(r.url());});
  if(!live) page.on('request',r=>{
    if(r.method()!=='GET'||r.url().includes('/api/'))errors.push(r.url());
  });
  const link=name=>page.getByRole('link',{name,exact:true}).first();
  const button=name=>page.getByRole('button',{name,exact:true}).first();
  await page.goto(url+(capture?'#/overview':''));
  if(live){
    await checkIdentity(page.locator('aside .identity'));
    await link('New comparison').click();
    await page.getByLabel('Project name').fill('Shop test');
    await button('Configure tests').click();
    await button('Save project').click();
    await page.getByText('Saved locally').waitFor();
    // Keep the real controller responses, but make health slower than the
    // active polling interval. Repeated polls must not mask completion.
    await page.route('**/api/health', async route => {
      await wait(1600);
      await route.continue();
    });
    await button('Launch validation').click();
    await page.locator('.page-title .RUNNING, .page-title .QUEUED').waitFor({timeout: 10000});
    await page.locator('.page-title .FAIL').waitFor({timeout: 15000});
    await page.unrouteAll({behavior:'wait'});
    await page.locator('.score a').filter({hasText:/^Read inventory$/}).click();
    const targeted = page.locator('.evidence.targeted[open]');
    await targeted.waitFor();
    assert(page.url().endsWith('/tests/0'));
    assert(await targeted.locator(':scope > summary').evaluate(node=>node===document.activeElement));
    const change = targeted.getByRole('row').filter({hasText:'/body/id'});
    assert.deepEqual(await change.locator('td').allTextContents(), ['42','"42"']);
    assert.equal(await targeted.locator('.raw-evidence').evaluate(node=>node.open),false);
    await targeted.locator('.raw-evidence summary').click();
    assert.equal(await targeted.locator('.raw-evidence pre').count(),2);
    await targeted.locator('.expected summary').click();
    assert.equal(JSON.parse(await targeted.locator('.expected pre').textContent()).fields.id,42);
    await page.locator('.run-tabs').getByRole('link',{name:'Overview'}).click();
    const technical = page.locator('.technical-details');
    assert.equal(await technical.evaluate(node=>node.open),false);
    await technical.locator(':scope > summary').click();
    await page.locator('.stage-link').filter({hasText:'schema'}).click();
    await page.locator('.targeted[open] .expected summary').click();
    assert(page.url().endsWith('/tests/2'));
    assert.equal(JSON.parse(await targeted.locator('.expected pre').textContent()).schema.type,'object');
    await link('API diff').click();
    await page.locator('.fields code').first().waitFor();
    await link('Performance').click();
    const slider = page.getByRole('slider', {name:'Inspect latency sample'});
    await slider.waitFor();
    await slider.press('ArrowRight');
    assert.equal(await slider.inputValue(), '2');
    const id = new URL(page.url()).hash.split('/')[2];
    const {metrics, manifest} = await (await page.request.get(url+'api/runs/'+id)).json();
    const legend = await page.locator('.chart .legend').textContent();
    const table = page.getByRole('table',{name:'Latency and reliability'});
    for (const side of ['baseline','candidate']) {
      assert(legend.includes(metrics[side].samples[1].toFixed(3)+' ms'));
      assert((await table.getByRole('row',{name:/p95/}).textContent()).includes(metrics[side].p95.toFixed(3)+' ms'));
    }
    assert((await page.locator('.workload').textContent()).includes('GET '+manifest.performance.path));
    await link('Report').click();
    for(const format of ['HTML','JSON']){
      const [download]=await Promise.all([page.waitForEvent('download'),button(format).click()]);
      const output=await readFile(await download.path(),'utf8');
      if(format==='JSON') assert.equal(JSON.parse(output).status,'FAIL');
      else assert.match(output,/Shop test.*FAIL/);
    }
    await checkApiPlan(page, url);
    await checkWebsitePlan(page, url);
    // Fail only health in this browser. The run and its history still come from SQLite.
    await page.route('**/api/health', route => route.fulfill({
      status: 503, json: {error: 'Worker stopped. Check local storage and restart.'}
    }));
    await page.goto(url + '#/history');
    await page.reload();
    await page.getByRole('alert').getByText(/Worker stopped/).waitFor();
    await page.locator('.runs a.project').filter({hasText: 'Shop test'}).click();
    await link('API diff').click();
    await page.locator('.fields code').first().waitFor();
    await link('New comparison').click();
    assert(await button('Configure tests').isDisabled());
    assert(errors.includes(url+'api/health'));
    assert.deepEqual(errors.filter(entry => entry !== url+'api/health'), []);
    errors.length=0;
  } else {
    if(!capture){
      await checkLoading(browser, url);
      await checkTour(page);
      await link('View live demo').click();
    }
    await page.locator('.runs tbody tr').nth(3).waitFor();
    await page.evaluate(()=>document.fonts.ready);
    if(capture)await page.screenshot({path:'reports/dashboard.png'});
    assert.equal(await page.locator('input[type=file]').count(),0);
    await page.locator('.project').filter({hasText:'Website'}).first().click();
    await link('Screenshots').click();
    const imgs=page.locator('.evidence img');
    await imgs.nth(3).waitFor();
    assert.equal(await imgs.evaluateAll(images=>images.every(i=>i.naturalWidth>0)),true);
    await page.setViewportSize({width:390,height:844});
    await checkIdentity(page.locator('.top>.byline'));
    await page.screenshot({path:'build/mobile.png'});
    if (!capture) await checkTour(page, true);
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    await page.goto(url+'#/new');
    await page.getByText('Appearance',{exact:true}).waitFor();
    assert.equal(await page.locator('input[type=file],form').count(),0);
    await checkHistory(page, url);
    await checkVisual(page, url);
    if (!capture) await checkStorageFallback(browser, url);
  }
  assert.deepEqual(errors,[]);
  console.log(live?'Local wizard, comparison and exports passed.':'Read-only Pages, responsive layout and PNG evidence passed.');
} finally {
  server.kill();
  if(server.exitCode===null&&server.signalCode===null) await once(server,'exit');
  await browser?.close();
  await rm(state,{recursive:true,force:true});
}

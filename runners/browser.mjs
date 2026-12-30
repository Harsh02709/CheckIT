import { existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { setTimeout as wait } from 'node:timers/promises';
import { chromium } from 'playwright';
import AxeBuilder from '@axe-core/playwright';
import { unzipSync, zipSync, strFromU8, strToU8 } from 'fflate';
import pixelmatch from 'pixelmatch';
import { PNG } from 'pngjs';
import { comparison } from './api.mjs';

// Chromium coverage retains URL fragments. HTTP requests never send them.
const requestURL = url => url.split('#', 1)[0];

function inline(bytes, mime) {
  if (bytes.length > 400000) throw new Error('Browser artifact exceeds 400 kB');
  return `data:${mime};base64,${Buffer.from(bytes).toString('base64')}`;
}

// Playwright writes absolute filenames in its stack index even with sources disabled.
// Only process a fresh trace. Bound the compressed file and expanded entries
// before unpacking page-controlled snapshots and resources into memory.
async function traceData(path) {
  if ((await stat(path)).size > 1024 * 1024) throw new Error('Playwright trace exceeds 1 MiB');
  let remaining = 8 * 1024 * 1024;
  const files = unzipSync(await readFile(path), {
    filter(entry) {
      remaining -= entry.originalSize;
      if (remaining < 0) throw new Error('Expanded Playwright trace exceeds 8 MiB');
      return true;
    },
  });
  const stack = JSON.parse(strFromU8(files['trace.stacks']));
  stack.files = stack.files.map(file => file.split(/[\\/]/).at(-1));
  files['trace.stacks'] = strToU8(JSON.stringify(stack));
  return inline(zipSync(files), 'application/zip');
}

// A visible status can still be pending. Re-resolve the locator after each
// render and share one deadline across appearance and text changes.
async function visibleText(locator, expected, timeout) {
  const visible = locator.filter({ visible: true });
  const deadline = performance.now() + timeout;
  let actual;
  let remaining = timeout;
  while (remaining > 0) {
    try {
      actual = (await visible.innerText({ timeout: remaining })).trim();
    } catch (error) {
      // Preserve a real mismatch if the element subsequently disappears.
      if (error.name !== 'TimeoutError' || actual === undefined) throw error;
      return actual;
    }
    if (actual === expected) return actual;
    const delay = Math.min(50, (deadline - performance.now()) / 2);
    if (delay > 0) await wait(delay);
    remaining = Math.ceil(deadline - performance.now());
  }
  return actual;
}

async function perform(page, journey, origin, errors, timeout) {
  const response = await page.goto(origin + journey.path, { waitUntil: 'load', timeout: 5000 });
  if (!response?.ok()) errors.push('Navigation returned ' + response?.status());
  const steps = [];
  for (const action of journey.steps) {
    const locator = page.locator(action.selector);
    try {
      if (!('text' in action)) await locator.waitFor({ state: 'visible' });
      if (action.click) {
        await locator.click();
        steps.push({ selector: action.selector, clicked: true });
      } else if ('fill' in action) {
        await locator.fill(action.fill);
        steps.push({ selector: action.selector, filled: true });
      } else {
        const actual = await visibleText(locator, action.text, timeout);
        const display = actual.length > 1024 ? actual.slice(0, 1024) + '… [truncated]' : actual;
        steps.push({ selector: action.selector, actual: display, expected: action.text });
        if (actual !== action.text) errors.push(`Unexpected text at ${action.selector}`);
      }
    } catch (error) {
      if (error.name !== 'TimeoutError') throw error;
      errors.push(`Timed out at ${action.selector}`);
      break;
    }
  }
  return steps;
}

async function visit(browser, origin, plan, viewport, zipPath) {
  const context = await browser.newContext({
    viewport, serviceWorkers: 'block', locale: 'en-US', timezoneId: 'UTC',
    reducedMotion: 'reduce', acceptDownloads: false,
  });
  const errors = [];
  const record = message => {
    if (errors.length < 20) errors.push(message.slice(0, 160));
    else if (errors.length === 20) errors.push('Additional browser diagnostics omitted');
  };
  await context.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin === origin) return route.continue();
    record('Blocked cross-origin request');
    return route.abort();
  });
  await context.routeWebSocket('**/*', socket => {
    record('Blocked WebSocket connection');
    return socket.close();
  });
  const page = await context.newPage();
  const timeout = plan.timeoutMs ?? 1500;
  page.setDefaultTimeout(timeout);
  page.on('popup', popup => {
    record('Blocked popup window');
    popup.close().catch(() => record('Could not close popup'));
  });
  page.on('framenavigated', frame => {
    if (frame === page.mainFrame() && new URL(frame.url()).origin !== origin) {
      record('Navigation left the assigned website origin');
    }
  });
  page.on('pageerror', e => record('Exception: ' + e.message));
  page.on('console', msg => {
    if (msg.type() === 'error') record('Console: ' + msg.text());
  });
  page.on('requestfailed', r => record('Failed request: ' + r.failure()?.errorText));
  const scripts = new Set();
  page.on('response', response => {
    if (plan.build === 'typescript' && response.ok() &&
        response.request().resourceType() === 'script' && new URL(response.url()).pathname === '/app.js' &&
        new URL(response.url()).origin === origin) scripts.add(requestURL(response.url()));
    if (response.status() >= 400) record('Request returned HTTP ' + response.status());
  });
  // A preload can produce HTTP 200 without running the module. Match actual
  // execution to the response URL, and retain only the hash of Chromium's source.
  if (plan.build === 'typescript') await page.coverage.startJSCoverage({ resetOnNavigation: false });
  await context.tracing.start({ snapshots: true, screenshots: false, sources: false });
  const steps = await perform(page, plan.journey, origin, errors, timeout);
  const screenshot = await page.screenshot({ animations: 'disabled', timeout: 4000 });
  await context.tracing.stop({ path: zipPath });
  const behavior = { steps };
  if (plan.build === 'typescript') {
    const coverage = await page.coverage.stopJSCoverage();
    const executed = coverage.find(entry => scripts.has(requestURL(entry.url)) &&
      entry.functions.some(fn => fn.ranges.some(range => range.count > 0)));
    behavior.compiledScriptLoaded = scripts.size > 0;
    if (!scripts.size) record('Journey did not load the compiled /app.js script');
    else if (!executed) record('Journey did not execute the compiled /app.js script');
    else if (typeof executed.source !== 'string') throw new Error('Compiled script coverage unavailable');
    else behavior.executedSha256 = createHash('sha256').update(executed.source).digest('hex');
  }
  // Freeze journey diagnostics after the screenshot, trace and optional
  // script coverage. Later axe scans have a separate observation window.
  behavior.errors = [...errors];
  return { page, behavior, screenshot, trace: await traceData(zipPath) };
}

async function audit({ page }) {
  const axe = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze();
  if (!axe.passes.length) throw new Error('No applicable accessibility rules ran');
  const violations = axe.violations.map(v => ({ id: v.id, impact: v.impact, count: v.nodes.length }));
  return {
    passed: axe.passes.length, violations, incomplete: axe.incomplete.map(rule => rule.id),
    errors: violations.map(v => v.id),
  };
}

export class BrowserSession {
  views = [];

  constructor(launcher = chromium) {
    this.launcher = launcher;
  }

  async journeys(plan, origins) {
    this.temp = await mkdtemp(join(tmpdir(), 'checkit-'));
    const executablePath = existsSync(chromium.executablePath()) ? undefined :
      (existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : undefined);
    try {
      const env = { HOME: this.temp, PATH: process.env.PATH, LANG: 'C.UTF-8' };
      if (process.platform === 'win32') {
        // Chromium needs system libraries and a writable private profile.
        Object.assign(env, { SystemRoot: process.env.SystemRoot, WINDIR: process.env.WINDIR,
          TEMP: this.temp, TMP: this.temp, USERPROFILE: this.temp, LOCALAPPDATA: this.temp });
      }
      this.browser = await this.launcher.launch({ executablePath, timeout: 10000, env });
    } catch (cause) {
      throw new Error('Chromium failed to launch. Install Playwright Chromium and its system dependencies.', { cause });
    }
    for (const viewport of plan.viewports) {
      const title = `${viewport.width} × ${viewport.height}`;
      const sides = await Promise.all(origins.map((origin, index) =>
        visit(this.browser, origin, plan, viewport, join(this.temp, index + '.zip'))));
      this.views.push({ title, sides });
    }
    return this.views.map(({ title, sides }, index) => ({
      index,
      ...comparison('browser', plan.journey.name + ' · ' + title, sides.map(s => s.behavior)),
      traces: { baseline: sides[0].trace, candidate: sides[1].trace },
    }));
  }

  async accessibility() {
    const findings = [];
    for (const [index, { title, sides }] of this.views.entries()) {
      const results = await Promise.all(sides.map(audit));
      findings.push({ index, ...comparison('accessibility', 'WCAG checks · ' + title, results) });
      await Promise.all(sides.map(s => s.page.context().close()));
    }
    return findings;
  }

  visual(threshold) {
    return this.views.map((view, index) => ({ index, ...visual(view, threshold) }));
  }

  async close() {
    try {
      await this.browser?.close();
    } finally {
      if (this.temp) await rm(this.temp, { recursive: true, force: true });
    }
  }
}

export function visual({ title, sides }, threshold) {
  const [a, b] = sides.map(s => PNG.sync.read(s.screenshot));
  if (a.width !== b.width || a.height !== b.height) throw new Error('Screenshot sizes do not match');
  const changedPixels = pixelmatch(a.data, b.data, null, a.width, a.height, { threshold: .1 });
  const changedPercent = 100 * changedPixels / (a.width * a.height);
  return {
    category: 'visual', name: 'Viewport · ' + title, status: changedPercent > threshold ? 'FAIL' : 'PASS',
    blocking: false, changedPixels, changedPercent,
    message: `${changedPercent.toFixed(2)}% changed · advisory threshold ${threshold}%`,
    baseline: inline(sides[0].screenshot, 'image/png'), candidate: inline(sides[1].screenshot, 'image/png'),
  };
}

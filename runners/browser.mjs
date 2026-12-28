import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { chromium } from 'playwright';
import AxeBuilder from '@axe-core/playwright';
import pixelmatch from 'pixelmatch';
import { PNG } from 'pngjs';
import { comparison } from './api.mjs';

function inline(bytes, mime) {
  if (bytes.length > 400000) throw new Error('Browser artifact exceeds 400 kB');
  return `data:${mime};base64,${bytes.toString('base64')}`;
}

async function perform(page, journey, origin, errors) {
  const response = await page.goto(origin + journey.path, { waitUntil: 'load', timeout: 5000 });
  if (!response?.ok()) errors.push('Navigation returned ' + response?.status());
  const steps = [];
  for (const action of journey.steps) {
    const locator = page.locator(action.selector);
    try {
      await locator.waitFor({ state: 'visible' });
      if (action.click) {
        await locator.click();
        steps.push({ selector: action.selector, clicked: true });
      } else if ('fill' in action) {
        await locator.fill(action.fill);
        steps.push({ selector: action.selector, filled: true });
      } else {
        const actual = await locator.innerText();
        steps.push({ selector: action.selector, actual, expected: action.text });
        if (actual.trim() !== action.text) errors.push(`Unexpected text at ${action.selector}`);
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
  try {
    const errors = [];
    await context.route('**/*', route => {
      const url = new URL(route.request().url());
      if (url.origin === origin) return route.continue();
      errors.push('Blocked cross-origin request');
      return route.abort();
    });
    await context.routeWebSocket('**/*', socket => socket.close());
    const page = await context.newPage();
    page.setDefaultTimeout(plan.timeoutMs ?? 1500);
    page.on('pageerror', e => errors.push('Exception: ' + e.message.slice(0, 128)));
    page.on('console', msg => {
      if (msg.type() === 'error') errors.push('Console: ' + msg.text().slice(0, 128));
    });
    page.on('requestfailed', r => errors.push('Failed request: ' + r.failure()?.errorText));
    page.on('response', response => {
      if (response.status() >= 400) errors.push('Request returned HTTP ' + response.status());
    });
    await context.tracing.start({ snapshots: true, screenshots: false, sources: false });
    const steps = await perform(page, plan.journey, origin, errors);
    const screenshot = await page.screenshot({ animations: 'disabled', timeout: 4000 });
    await context.tracing.stop({ path: zipPath });
    const trace = inline(await readFile(zipPath), 'application/zip');
    const axe = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze();
    if (!axe.passes.length) throw new Error('No applicable accessibility rules ran');
    const violations = axe.violations.map(v => ({ id: v.id, impact: v.impact, count: v.nodes.length }));
    return {
      behavior: { steps, errors }, screenshot, trace,
      accessibility: {
        passed: axe.passes.length, violations, incomplete: axe.incomplete.map(rule => rule.id),
        errors: violations.map(v => v.id),
      },
    };
  } finally {
    await context.close();
  }
}

export async function journeys(plan, origins) {
  const temp = await mkdtemp(join(tmpdir(), 'checkit-'));
  let browser;
  try {
    const executablePath = existsSync(chromium.executablePath()) ? undefined :
      (existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : undefined);
    browser = await chromium.launch({
      executablePath, timeout: 10000, env: { HOME: temp, PATH: process.env.PATH, LANG: 'C.UTF-8' },
    });
    const views = [];
    for (const viewport of plan.viewports) {
      const title = `${viewport.width} × ${viewport.height}`;
      const sides = await Promise.all(origins.map((origin, index) =>
        visit(browser, origin, plan, viewport, join(temp, index + '.zip'))));
      views.push({ title, sides });
    }
    return views;
  } finally {
    try { await browser?.close(); } finally { await rm(temp, { recursive: true, force: true }); }
  }
}

export function behavior({ title, sides }, name) {
  return {
    ...comparison('browser', name + ' · ' + title, sides.map(s => s.behavior)),
    traces: { baseline: sides[0].trace, candidate: sides[1].trace },
  };
}

export function accessibility({ title, sides }) {
  return comparison('accessibility', 'WCAG checks · ' + title, sides.map(s => s.accessibility));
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

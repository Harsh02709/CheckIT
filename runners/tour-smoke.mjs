import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

export async function checkTour(page, mobile = false) {
  const {seconds, cues} = JSON.parse(await readFile('reports/tour.json', 'utf8'));
  const trigger = page.getByRole('button', {name: mobile ? /^Watch tour/ : /^Watch walkthrough/});
  const dialog = page.getByRole('dialog', {name: 'CheckIT walkthrough'});
  await trigger.waitFor();
  assert.equal(await page.locator('video').count(), 0);
  if (!mobile) {
    assert(!await page.evaluate(() => performance.getEntriesByType('resource')
      .some(entry => /walkthrough\.(mp4|webm)/.test(entry.name))));
  }
  await trigger.press('Enter');
  const player = dialog.locator('video');
  await player.waitFor();
  await page.waitForFunction(() => document.querySelector('video')?.currentTime > 0, null, {timeout: 15000});
  const duration = await player.evaluate(video => video.duration);
  assert(duration > 0 && duration <= 180 && Math.abs(duration - seconds) < 1);
  assert(await player.evaluate(video => video.videoWidth > 0 && video.controls && video.playsInline));
  await dialog.locator('summary').click();
  const timestamps = dialog.getByRole('button', {name: /^Play from/});
  assert.equal(await timestamps.count(), cues.length);
  assert(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth));
  const i = Math.floor(cues.length / 2);
  await timestamps.nth(i).click();
  await page.waitForFunction(at => document.querySelector('video').currentTime >= at - 0.1, cues[i].at, {timeout: 10000});
  if (mobile) await dialog.getByRole('button', {name: 'Close walkthrough'}).click();
  else await page.keyboard.press('Escape');
  await player.waitFor({state:'detached'});
  assert(await trigger.evaluate(el => el === document.activeElement));
}

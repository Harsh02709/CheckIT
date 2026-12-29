import assert from 'node:assert/strict';
import { validatePlan } from './plan.mjs';

// Exercise native form constraints and the shared JSON editor without adding
// another browser job to the live smoke suite.
export async function checkWebsitePlan(page, url) {
  const viewport = page.viewportSize();
  const button = name => page.getByRole('button', {name, exact: true});
  const group = name => page.getByRole('group', {name, exact: true});
  const valid = () => page.locator('form').evaluate(form => form.checkValidity());
  await page.goto(url + '#/new');
  await button('Website').click();
  await button('Configure tests').click();
  await page.getByLabel('Journey name').fill('Booking checks');
  await button('Add step').click();
  const fourth = group('Step 4');
  await fourth.getByLabel('Selector').fill('h1');
  assert.equal(await valid(), false);
  await fourth.getByLabel('Action').selectOption('fill');
  await fourth.getByLabel('Fill value').fill('Example');
  await fourth.getByLabel('Action').selectOption('text');
  await fourth.getByLabel('Expected text').fill('Find your next train');
  await button('Move step 4 up').click();
  assert.equal(await group('Step 3').getByLabel('Selector').inputValue(), 'h1');
  await button('Remove step 3').click();
  await page.setViewportSize({width: 390, height: 844});
  await button('Add viewport').click();
  assert.equal(await button('Add viewport').isDisabled(), true);
  const third = group('Viewport 3');
  const width = third.getByLabel('Width');
  const height = third.getByLabel('Height');
  assert(await width.evaluate(input => input === document.activeElement));
  await width.fill('390');
  await height.fill('844');
  assert.equal(await height.inputValue(), '844');
  assert.equal(await width.inputValue(), '390');
  assert.match(await width.evaluate(input => input.validationMessage), /repeats/);
  assert.equal(await valid(), false);
  await width.fill('319');
  assert.equal(await valid(), false);
  await width.fill('800');
  assert.equal(await valid(), true);
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await button('Remove viewport 2').click();
  await button('JSON plan').click();
  const editor = page.getByRole('textbox', {name: 'checkit.json'});
  const manifest = validatePlan(JSON.parse(await editor.inputValue()), 'web');
  assert.equal(manifest.journey.name, 'Booking checks');
  assert.equal(manifest.journey.steps.length, 3);
  assert.deepEqual(manifest.viewports[1], {width: 800, height: 844});
  await editor.fill(JSON.stringify({...manifest, viewports: []}));
  assert.equal(await valid(), false);
  await editor.fill(JSON.stringify(manifest));
  await button('Form').click();
  assert.equal(await valid(), true);
  await page.setViewportSize(viewport);
}

import assert from 'node:assert/strict';

// Use the four public recordings. Do not submit a job in the static viewer.
export async function checkHistory(page, url) {
  const viewport = page.viewportSize();
  const chooser = page.getByLabel('Choose a run to compare');
  for (const [id, prior, width] of [[4, 2, 390], [3, 1, 1240]]) {
    await page.setViewportSize({width, height: 844});
    await page.goto(url + '#/run/' + id);
    await page.getByRole('link', {name: 'Compare runs'}).click();
    const outcomes = page.getByRole('table', {name: 'Check outcomes'});
    await outcomes.waitFor();
    assert.equal(await chooser.inputValue(), String(prior));
    await page.getByRole('table', {name: 'Performance measurements'}).waitFor();
    const changed = await outcomes.locator('tbody tr.changed').count();
    assert.ok(changed > 0);
    await page.getByRole('button', {name: 'Changed ' + changed}).click();
    assert.equal(await outcomes.locator('tbody tr').count(), changed);
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await chooser.selectOption('');
    await outcomes.waitFor({state: 'detached'});
    await chooser.selectOption(String(prior));
    await outcomes.waitFor();
    await page.getByRole('button', {name: 'Changed ' + changed}).click();
    const evidence = outcomes.locator('tbody tr').first().getByRole('link').first();
    const href = await evidence.getAttribute('href');
    assert.equal(href, '#/run/'+prior+'/tests/0');
    await evidence.click();
    await page.locator('.targeted[open]').waitFor();
    assert.equal(new URL(page.url()).hash,href);
    assert.equal(await page.locator('.evidence[open]').count(),1);
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await page.goBack();
    await outcomes.waitFor();
    assert.equal(await chooser.inputValue(), String(prior));
    assert.equal(await page.getByRole('button', {name:'Changed '+changed}).getAttribute('aria-pressed'),'true');
    assert.equal(await outcomes.locator('tbody tr').count(), changed);
  }
  await page.setViewportSize(viewport);
}

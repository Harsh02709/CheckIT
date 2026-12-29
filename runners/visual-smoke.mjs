import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PNG } from 'pngjs';

// Check every displayed highlight against the saved execution, including a
// passing control. The downloaded PNG must retain its original dimensions.
export async function checkVisual(page,url) {
  const archive = JSON.parse(await readFile('reports/runs.json','utf8'));
  const original = page.viewportSize();
  for (const run of archive.filter(r=>r.kind==='web')) {
    await page.goto(url+'#/run/'+run.id+'/visual');
    const visuals = run.checks.filter(c=>c.category==='visual');
    for (const [i,check] of visuals.entries()) {
      const viewport=run.manifest.viewports[check.index];
      await page.setViewportSize({width:i ? 390 : 1280,height:910});
      const card = page.locator('.evidence').nth(i);
      await card.getByRole('button',{name:'Difference'}).click();
      await card.locator('.pixel-map img').waitFor();
      assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
      const [download] = await Promise.all([
        page.waitForEvent('download'),
        card.getByRole('link',{name:'Save difference'}).click(),
      ]);
      const {data,width,height}=PNG.sync.read(await readFile(await download.path()));
      assert.equal(width,viewport.width);
      assert.equal(height,viewport.height);
      let highlights=0;
      for (let j=0;j<data.length;j+=4) {
        if (data[j]===230 && data[j+1]===31 && data[j+2]===79) highlights++;
      }
      assert.equal(highlights,check.changedPixels);
      await card.getByRole('button',{name:'Overlay'}).click();
      const slider=card.getByRole('slider');
      await slider.press('ArrowRight');
      assert.equal(await slider.inputValue(),'51');
      await card.getByRole('button',{name:'Side by side'}).click();
      assert.equal(await card.locator('.pair img').count(),2);
    }
  }
  await page.setViewportSize(original);
}

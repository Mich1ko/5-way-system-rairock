import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { chromium, expect } from '@playwright/test';
import { launch } from './support/server.mjs';
import { RAIROCK_FLOOR } from '../rairock-floor-plan.js';

const executablePath = process.env.PLAYWRIGHT_EXECUTABLE_PATH || [
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
].find(file => fs.existsSync(file));

test('sketch renders all groups and chairs, fits tablets, and saves tables beyond the old map limits', { timeout: 60000 }, async () => {
  const app = await launch();
  const browser = await chromium.launch({ headless: true, ...(executablePath ? { executablePath } : {}) });
  try {
    const context = await browser.newContext({ hasTouch:true, isMobile:true, serviceWorkers:'block', viewport: { width: 1440, height: 1000 } });
    await context.request.post(`${app.base}/rairock/api/login`, { data: { role: 'admin', secret: 'test-password' } });
    const page = await context.newPage(), errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(`${app.base}/rairock/pos`);
    const map = page.getByRole('group', { name: 'Floor map', exact: true });
    await expect(map.locator('.fm-table')).toHaveCount(26);
    await expect(map.locator('.fm-chair')).toHaveCount(147);
    await expect(map).not.toContainText('ALL 6 Seaters');
    await expect(map.locator('.fm-seating-note')).toHaveCount(0);
    await expect(map).toContainText('TENT');
    await expect(map).toContainText('CASHIER');
    for (const [number, seats] of [[3,4], [4,4], [8,8], [9,8], [11,10], [12,4], [13,4], [26,1], ...Array.from({ length: 12 }, (_, i) => [14 + i,6])]) {
      const table = map.getByRole('button', { name: new RegExp(`^Table ${number}, ${seats} seats,`) });
      await expect(table.locator('.fm-chair')).toHaveCount(seats);
    }
    // All tables must fit on first load, without pressing Fit map.
    await expect(page.getByRole('button', { name: 'Fit map', exact: true })).toHaveAttribute('aria-pressed','true');
    const single = map.getByRole('button', { name: /^Table 26,/ });
    const four = map.getByRole('button', { name: /^Table 12,/ });
    const singleTop = await single.locator('.fm-top').boundingBox();
    const fourTop = await four.locator('.fm-top').boundingBox();
    assert.ok(Math.abs(singleTop.width - fourTop.width) < .1 && Math.abs(singleTop.height - fourTop.height) < .1);
    assert.ok(Math.abs(singleTop.y - fourTop.y) < .1);
    const label = await single.locator('text').boundingBox();
    assert.ok(label.x >= singleTop.x + 2 && label.x + label.width <= singleTop.x + singleTop.width - 2);
    assert.ok(label.y >= singleTop.y && label.y + label.height <= singleTop.y + singleTop.height);
    await single.click();
    await expect(page.getByRole('button', { name: 'Yes, Table 26', exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'No', exact: true }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    if (process.env.RAIROCK_SCREENSHOT_DIR) {
      fs.mkdirSync(process.env.RAIROCK_SCREENSHOT_DIR, { recursive: true });
      await map.screenshot({ path: path.join(process.env.RAIROCK_SCREENSHOT_DIR, 'rairock-arranged-layout.png') });
    }
    for (const viewport of [{ width: 1440, height: 1000 }, { width: 1484, height: 820 }, { width: 1280, height: 800 }, {width:1280,height:620}, {width:1067,height:600}, {width:1067,height:540}, {width:1024,height:552}, {width:960,height:540}, { width: 800, height: 1280 }, {width:768,height:1024}, {width:600,height:800}]) {
      await page.setViewportSize(viewport);
      await expect(map.getByRole('button', { name: /^Table 25,/ })).toBeVisible();
      await expect.poll(async()=>page.locator('.floor-map-viewport').evaluate(el=>Math.abs(el.clientWidth-el.querySelector('svg').viewBox.baseVal.width))).toBeLessThan(1);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
      const geometry=await page.locator('.floor-map-viewport').evaluate(el=>{
        const room=el.querySelector('.fm-room').getBoundingClientRect(), frame=el.getBoundingClientRect();
        const hit=[...el.querySelectorAll('.fm-hit')].map(t=>{const r=t.getBoundingClientRect();return {x:r.x,y:r.y,w:r.width,h:r.height};});
        return {width:el.clientWidth,height:el.clientHeight,contentWidth:el.scrollWidth,contentHeight:el.scrollHeight,roomWidth:room.width,roomHeight:room.height,hit,
          outside:hit.filter(r=>r.x<frame.x-1 || r.y<frame.y-1 || r.x+r.w>frame.right+1 || r.y+r.h>frame.bottom+1)};
      });
      assert.ok(geometry.contentWidth<=geometry.width+1 && geometry.contentHeight<=geometry.height+1,`Default map must fit ${JSON.stringify(viewport)}: ${JSON.stringify(geometry)}`);
      assert.ok(geometry.roomWidth>=geometry.width-10 && geometry.roomHeight>=geometry.height-10,`Room should fill its available screen ${JSON.stringify(viewport)}: ${JSON.stringify(geometry)}`);
      assert.deepEqual(geometry.outside,[],`All table targets must fit ${JSON.stringify(viewport)}`);
      for(const box of geometry.hit)assert.ok(box.w>=43.9 && box.h>=43.9,'Touch targets must be at least 44px');
      for(const [i,a] of geometry.hit.entries())for(const b of geometry.hit.slice(i+1)){
        assert.ok(a.x+a.w<=b.x+1 || b.x+b.w<=a.x+1 || a.y+a.h<=b.y+1 || b.y+b.h<=a.y+1,`Touch targets must not overlap ${JSON.stringify(viewport)}: ${JSON.stringify(a)} ${JSON.stringify(b)}`);
      }
      for(const table of await map.locator('.fm-table').all())await expect(table).toBeInViewport({ratio:1});
      if (process.env.RAIROCK_SCREENSHOT_DIR) {
        fs.mkdirSync(process.env.RAIROCK_SCREENSHOT_DIR, { recursive: true });
        await page.screenshot({ path: path.join(process.env.RAIROCK_SCREENSHOT_DIR, `sketch-${viewport.width}x${viewport.height}.png`), fullPage: true });
      }
    }
    await page.getByRole('button',{name:'Larger tables',exact:true}).click();
    await expect(page.getByRole('button',{name:'Fit map',exact:true})).toHaveAttribute('aria-pressed','false');
    await page.getByRole('button',{name:'Fit map',exact:true}).click();
    await expect(page.getByRole('button',{name:'Fit map',exact:true})).toHaveAttribute('aria-pressed','true');
    await page.setViewportSize({ width: 1440, height: 1100 });
    await page.goto(`${app.base}/rairock/admin`);
    await page.getByRole('link', { name: 'Tables & menu', exact: false }).click();
    const table = page.getByRole('button', { name: /^Table 25,/ });
    await expect(table).toBeVisible();
    await table.scrollIntoViewIfNeeded();
    const before = await table.locator('.fm-top').boundingBox();
    const saved = page.waitForResponse(response => response.url().endsWith('/api/admin/tables/25') && response.request().method() === 'PATCH');
    await page.mouse.move(before.x + before.width / 2, before.y + before.height / 2);
    await page.mouse.down();
    await page.mouse.move(before.x + before.width / 2 - 5, before.y + before.height / 2 + 12, { steps: 4 });
    await page.mouse.up();
    const response = await saved;
    assert.equal(response.status(), 200);
    const moved = await response.json();
    assert.ok(moved.x > 1280 && moved.y > 720);
    assert.ok(moved.x + moved.w + 26 <= RAIROCK_FLOOR.width && moved.y + moved.h + 26 <= RAIROCK_FLOOR.height);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); await app.close(); }
});

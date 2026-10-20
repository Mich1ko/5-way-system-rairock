import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { chromium } from '@playwright/test';
import { launch } from './support/server.mjs';

const executablePath = process.env.PLAYWRIGHT_EXECUTABLE_PATH || [
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
].find(file => fs.existsSync(file));

test('RaiRock login and all five screens render on a tablet', { timeout: 90000 }, async () => {
  const app = await launch();
  let browser;
  try {
    browser = await chromium.launch({ headless: true, ...(executablePath ? { executablePath } : {}) });
    const context = await browser.newContext({ viewport: { width: 1024, height: 768 } });
    const page = await context.newPage(), errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(`${app.base}/admin`);
    await page.getByLabel('Password', { exact: true }).fill('test-password');
    await page.getByRole('button', { name: 'Open', exact: true }).click();
    await page.waitForURL('**/rairock/admin');
    await page.locator('.admin').waitFor();
    await context.request.post(`${app.base}/rairock/api/menu/requests`, {
      data: { name: 'Grilled Fish', category: 'Seafood', priceCents: 25000 },
    });
    for (const [role, selector] of [['pos', '.pos-main'], ['barista', '.pos-main'],
      ['inventory', '.stock'], ['kitchen', '.kitchen-page'], ['admin', '.admin']]) {
      await page.goto(`${app.base}/${role}`);
      await page.locator(selector).waitFor();
      assert.match(await page.title(), /RaiRock Seafoods/);
      assert.equal(await page.locator('html').getAttribute('data-store'), 'rairock');
      if (role === 'pos' || role === 'barista') {
        await page.getByText('Grilled Fish', { exact: true }).first().waitFor();
      }
    }
    assert.deepEqual(errors, []);
    if (process.env.RAIROCK_SCREENSHOT_DIR) {
      fs.mkdirSync(process.env.RAIROCK_SCREENSHOT_DIR, { recursive: true });
      await page.screenshot({ path: path.join(process.env.RAIROCK_SCREENSHOT_DIR, 'rairock-admin.png'), fullPage: true });
    }
  } finally { await browser?.close(); await app.close(); }
});

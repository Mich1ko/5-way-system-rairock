import test from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { chromium, expect } from '@playwright/test';
import { launch } from './support/server.mjs';
const executablePath = process.env.PLAYWRIGHT_EXECUTABLE_PATH ?? ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Google/Chrome/Application/chrome.exe'].find((p) => fs.existsSync(p));

test('a new stock board is filled from the paper; the unit is corrected and the first count saved', { timeout: 90000 }, async () => {
  const app = await launch({ paperStock: true }); let browser;
  try {
    const owner = await app.login('admin'), inspector = await app.login('inventory'), shots = process.env.SHOTS || os.tmpdir();
    browser = await chromium.launch({ headless: true, ...(executablePath ? { executablePath } : {}) });
    const open = async (cookie, url) => {
      const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, serviceWorkers: 'block' });
      const at = cookie.indexOf('='); await context.addCookies([{ name: cookie.slice(0, at), value: cookie.slice(at + 1), url: app.base }]);
      const page = await context.newPage(); page.errors = []; page.on('pageerror', (e) => page.errors.push(e.message));
      await page.goto(app.base + url); return page;
    };
    const page = await open(inspector, '/rairock/inventory'), card = (p, name) => p.getByRole('button', { name, exact: true });
    await expect(card(page, 'Tapa')).toContainText('Not counted');
    await expect(page.getByText('not set up yet')).toHaveCount(0);
    await page.screenshot({ path: path.join(shots, 'paper-stock-new.png') });
    await card(page, 'Tapa').click();
    await page.getByRole('radio', { name: 'RS · Count', exact: true }).check({ force: true });
    await page.getByLabel('Actual stock remaining').fill('24'); await page.getByLabel('Reason', { exact: true }).fill('First count');
    await page.getByRole('button', { name: 'Save movement', exact: true }).click();
    await expect(card(page, 'Tapa')).toContainText('24 portions');
    const admin = await open(owner, '/rairock/admin#inventory');
    await admin.getByRole('button', { name: 'Bar', exact: true }).click();
    await card(admin, 'Coke Zero').click(); await admin.getByRole('button', { name: 'Settings', exact: true }).click();
    await admin.getByRole('textbox', { name: /^Stock unit/ }).fill('cans'); await admin.getByRole('button', { name: 'Save settings', exact: true }).click();
    await expect(card(admin, 'Coke Zero')).toContainText('Counted in cans');
    await page.screenshot({ path: path.join(shots, 'paper-stock-counted.png') });
    assert.deepEqual([...page.errors, ...admin.errors], []);
  } finally { await browser?.close(); await app.close(); }
});

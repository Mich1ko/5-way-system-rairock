import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { chromium, expect } from '@playwright/test';
import { launch } from './support/server.mjs';

const executablePath = process.env.PLAYWRIGHT_EXECUTABLE_PATH || [
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
].find(file => fs.existsSync(file));

test('RaiRock floor-map checkout keeps portion prices and updates its own dashboard', { timeout: 90000 }, async () => {
  const app = await launch();
  const browser = await chromium.launch({ headless: true, ...(executablePath ? { executablePath } : {}) });
  try {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    await context.request.post(`${app.base}/rairock/api/login`, { data: { role: 'admin', secret: 'test-password' } });
    const page = await context.newPage(), errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(`${app.base}/rairock/pos`);
    await page.getByRole('heading', { name: 'Where are the customers sitting?', exact: true }).waitFor();
    await page.getByRole('button', { name: /^Table 1, .*free$/ }).click();
    await page.getByRole('button', { name: 'Yes, Table 1', exact: true }).click();
    await page.getByRole('button', { name: 'One more guest', exact: true }).click();
    await page.getByRole('button', { name: 'VIP', exact: true }).click();
    await page.getByRole('searchbox', { name: 'Search the menu', exact: true }).fill('Grilled Pompano');
    await page.getByRole('button', { name: /^Grilled Pompano,/ }).click();
    await page.getByLabel('Weight', { exact: true }).fill('650');
    await page.getByRole('radio', { name: 'g', exact: true }).check();
    await page.getByLabel('Final portion price').fill('450');
    await page.getByRole('button', { name: 'Add portion', exact: true }).click();
    await expect(page.locator('.cart-line')).toContainText('650 g');
    await page.getByRole('button', { name: 'Next: Complete order', exact: false }).click();
    await page.getByRole('button', { name: 'Complete order & send to kitchen', exact: true }).click();
  await page.getByRole('button', { name: 'No', exact: true }).click();
  await page.getByRole('button', { name: 'Next: Pay & print', exact: true }).click();
    await expect(page.locator('.pay-summary')).toContainText('Table 1');
    await page.getByRole('button', { name: 'Exact', exact: true }).click();
    await page.getByRole('button', { name: 'Complete sale', exact: true }).click();
    await page.getByRole('button', { name: 'No', exact: true }).click();
    await page.getByRole('button', { name: /^Table 1, .*occupied/ }).waitFor();
    await page.emulateMedia({ media: 'print' });
    await expect(page.locator('.print-receipt')).toBeVisible();
    await expect(page.locator('.print-receipt')).toContainText('RaiRock Seafoods');
    await expect(page.locator('.print-receipt')).toContainText('Table 1');
    await expect(page.locator('.print-receipt')).toContainText('650 g');
    await page.emulateMedia({ media: 'screen' });
    if (process.env.RAIROCK_SCREENSHOT_DIR) {
      fs.mkdirSync(process.env.RAIROCK_SCREENSHOT_DIR, { recursive: true });
      await page.screenshot({ path: path.join(process.env.RAIROCK_SCREENSHOT_DIR, 'rairock-floor-map.png'), fullPage: true });
    }
    const report = await (await context.request.get(`${app.base}/rairock/api/admin/day`)).json();
    assert.equal(report.orders[0].total_cents, 45000);
    assert.equal(report.orders[0].guests, 3);
    assert.equal(report.orders[0].customer_tag, 'vip');
    await page.goto(`${app.base}/rairock/admin`);
    await page.getByRole('heading', { name: 'KPI dashboard', exact: true }).waitFor();
    await page.locator('.kpi-dashboard[aria-busy=false]').waitFor();
    await expect(page.locator('.kpi-cards')).toContainText('450.00');
    assert.doesNotMatch(await page.locator('body').innerText(), /Caf[ée] Ambiente|Both stores/i);
    if (process.env.RAIROCK_SCREENSHOT_DIR) await page.screenshot({ path: path.join(process.env.RAIROCK_SCREENSHOT_DIR, 'rairock-kpi-dashboard.png'), fullPage: true });
    await page.getByRole('link', { name: 'Tables & menu', exact: false }).click();
    await page.getByPlaceholder('New table name').fill('RaiRock Patio');
    await page.getByRole('button', { name: 'Add table', exact: true }).click();
    await page.getByRole('button', { name: /^RaiRock Patio, .*free$/ }).waitFor();
    await page.getByRole('link', { name: 'Overview', exact: false }).click();
    await page.setViewportSize({ width: 390, height: 844 });
    await page.locator('.kpi-dashboard[aria-busy=false]').waitFor();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    assert.deepEqual(errors, []);
  } finally { await browser.close(); await app.close(); }
});

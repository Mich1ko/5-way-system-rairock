import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { chromium, expect } from '@playwright/test';
import { launch } from './support/server.mjs';

const executablePath = process.env.PLAYWRIGHT_EXECUTABLE_PATH ?? ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Google/Chrome/Application/chrome.exe'].find((file) => fs.existsSync(file));
async function till(run, options = {}) {
  const app = await launch(); let browser;
  try {
    browser = await chromium.launch({ headless: true, ...(executablePath ? { executablePath } : {}) });
    const context = await browser.newContext({ hasTouch: true, isMobile: true, viewport: { width: 1024, height: 552 }, serviceWorkers: 'block', ...options });
    await context.request.post(`${app.base}/rairock/api/login`, { data: { role: 'pos', secret: '5678' } });
    const page = await context.newPage(); await page.goto(`${app.base}/rairock/pos`);
    await page.getByRole('heading', { name: 'Where are the customers sitting?' }).waitFor();
    await run({ app, context, page });
  } finally { await browser?.close(); await app.close(); }
}

test('till: the page never slides under its header, and the order bar is one row on a small tablet', { timeout: 60000 }, () => till(async ({ page }) => {
  await page.getByRole('button', { name: /^Table 12, .*free$/ }).tap();
  await page.getByRole('button', { name: 'Yes, Table 12', exact: true }).tap();
  await page.locator('.menu-item').first().tap();
  await expect(page.getByText('Saved on this device', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Discard draft', exact: true })).toBeInViewport({ ratio: 1 });
  assert.equal(await page.locator('.pos-main').evaluate((el) => { el.scrollTop = 50; el.scrollLeft = 50; return el.scrollTop + el.scrollLeft; }), 0);
  for (const [width, height] of [[1024, 552], [1280, 800], [800, 1280], [600, 960]]) {
    await page.setViewportSize({ width, height });
    assert((await page.locator('.order-for').boundingBox()).height < 64, `order bar wraps at ${width}x${height}`);
    assert((await page.locator('.pos-head').boundingBox()).height < 80, `header wraps at ${width}x${height}`);
    for (const small of await page.locator('.order-for button').all()) assert((await small.boundingBox()).height >= 43.5, 'finger-sized');
  }
}));

test('till: tapping the "Waiting" note beside a table opens that table', { timeout: 60000 }, () => till(async ({ app, context, page }) => {
  const meal = (await (await context.request.get(`${app.base}/rairock/api/menu`)).json()).items.find((i) => i.pricing_mode === 'fixed' && i.sends_to_kitchen);
  await context.request.post(`${app.base}/rairock/api/orders`, { data: { clientId: 'waiting-note', deferredPayment: true, table: { tableId: 1, guests: 2, seatedAt: new Date().toISOString() }, items: [{ menuItemId: meal.id, qty: 1 }] } });
  const note = page.locator('.fm-status').first(); await note.waitFor(); await note.tap();
  await expect(page.getByRole('dialog', { name: /Bill out.*Table 1/ })).toBeVisible();
}));

test('receipts print from the device print screen; the stock sheet prints alone and sideways', { timeout: 60000 }, () => till(async ({ app, context, page }) => {
  await page.getByRole('button', { name: /Takeout.*no table/ }).tap();
  await page.locator('.menu-item').filter({ hasText: '₱' }).nth(3).tap();
  await page.getByRole('button', { name: 'Next: Pay & print', exact: true }).tap();
  await page.getByRole('button', { name: 'Yes, lock it in', exact: true }).tap();
  await page.getByRole('button', { name: 'Exact', exact: true }).tap();
  await page.evaluate(() => { window.print = () => {}; });
  await page.getByRole('button', { name: 'Complete sale', exact: true }).tap();
  await page.getByRole('button', { name: 'Yes, print', exact: true }).tap();
  await page.emulateMedia({ media: 'print' });
  await expect(page.locator('.print-receipt .r-total')).toBeVisible();
  await page.emulateMedia({ media: 'screen' });
  await context.request.post(`${app.base}/rairock/api/login`, { data: { role: 'admin', secret: 'test-password' } });
  await page.goto(`${app.base}/rairock/inventory`);
  await page.getByRole('button', { name: 'RS / IN / OUT', exact: true }).tap();
  await page.evaluate(() => { window.print = () => {}; });
  await page.getByRole('button', { name: 'Print sheet', exact: true }).tap();
  await page.emulateMedia({ media: 'print' });
  await expect(page.locator('.inventory-sheet')).toBeVisible();
  await expect(page.locator('.topbar .brand-name')).toBeHidden();
  await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
  assert.equal(await page.evaluate(() => document.documentElement.classList.contains('printing-stock')), false);
}));

test('a till opens from its own copy without a connection, and comes back by itself when it returns', { timeout: 90000 }, () => till(async ({ page }) => {
  await page.evaluate(async () => { await navigator.serviceWorker.ready; });
  await expect.poll(() => page.evaluate(() => caches.keys().then(async (k) => (await (await caches.open(k[0])).keys()).some((r) => r.url.includes('/assets/'))))).toBe(true);
  await page.reload();
  await page.getByRole('heading', { name: 'Where are the customers sitting?' }).waitFor();
  await page.context().setOffline(true);
  await expect(page.locator('.pos-head .badge.offline')).toBeVisible({ timeout: 25000 });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(page.locator('.seats-view')).toBeVisible({ timeout: 15000 });
  await page.context().setOffline(false);
  await expect(page.locator('.pos-head .badge.live')).toBeAttached({ timeout: 15000 });
}, { serviceWorkers: 'allow' }));

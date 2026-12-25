import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { chromium, expect } from '@playwright/test';
import { launch } from './support/server.mjs';

const executablePath = process.env.PLAYWRIGHT_EXECUTABLE_PATH || [
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
].find(p => fs.existsSync(p));
const screenshotDir = process.env.RAIROCK_SCREENSHOT_DIR;
async function shot(page, name) {
  if (!screenshotDir) return;
  fs.mkdirSync(screenshotDir, { recursive: true });
  await page.screenshot({ path: path.join(screenshotDir, name + '.png'), fullPage: true });
}

test('prototype UI works with RaiRock recipes, item cooking, pickups, heatmaps, receipt edits and the terminal', { timeout: 90000 }, async () => {
  const app = await launch(); let browser;
  try {
    browser = await chromium.launch({ headless: true, ...(executablePath ? { executablePath } : {}) });
    const owner = await app.login('admin');
    const request = async (url, body, method) => {
      const r = await app.request(url, owner, body, method); assert.ok(r.status < 400, JSON.stringify(r)); return r.data;
    };
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, serviceWorkers: 'block' });
    await context.addCookies([{ name: 'session_rairock', value: owner.split('=')[1], url: app.base }]);
    const page = await context.newPage(), errors = [];
    page.on('pageerror', e => errors.push(e.message));
    const single = await request('/api/menu/requests', { name: 'Prototype meal (Single)', category: 'Seafood', priceCents: 19900, sendsToKitchen: true });
    await request('/api/menu/requests', { name: 'Prototype meal (Family)', category: 'Seafood', priceCents: 49900, sendsToKitchen: true });
    const stock = await request('/api/inventory/items', { name: 'Fresh catch', unit: 'kg', quantity: 10, threshold: 2 });
    await page.goto(`${app.base}/rairock/admin#inventory`);
    await page.getByRole('button', { name: 'Menu stock links', exact: true }).click();
    await page.getByRole('combobox', { name: 'Menu item', exact: true }).selectOption(String(single.id));
    await page.getByRole('combobox', { name: 'Add a stock item' }).selectOption(String(stock.id));
    await page.getByRole('button', { name: 'Add', exact: true }).click();
    await page.getByRole('textbox', { name: /Fresh catch used per/ }).fill('0.25');
    await page.getByRole('button', { name: 'Save Prototype meal (Single)', exact: true }).click();
    await expect(page.getByText('Prototype meal (Single) saved', { exact: true })).toBeVisible();
    await shot(page, 'prototype-recipes');
    const portion = (await request('/api/menu')).items.find(m => m.pricing_mode === 'weight');
    const sale = await request('/api/orders', { clientId: 'prototype-browser', table: { tableId: 1, guests: 3, seatedAt: new Date().toISOString() }, items: [
      { menuItemId: single.id, qty: 1 }, { menuItemId: portion.id, qty: 1, manualPrice: true, unitPriceCents: 45000, weightValue: 650, weightUnit: 'g' },
    ] });
    assert.equal((await request('/api/inventory')).find(i => i.id === stock.id).quantity, 9.75);
    const pos = await context.newPage(); pos.on('pageerror', e => errors.push(e.message));
    await pos.goto(`${app.base}/rairock/pos`);
    await pos.getByRole('button', { name: /Takeout.*no table/ }).click();
    await pos.getByRole('searchbox', { name: 'Search the menu' }).fill('Prototype meal');
    await expect(pos.locator('.menu-item-group')).toHaveCount(1);
    await pos.getByRole('button', { name: /^Prototype meal \(Family\),/ }).click();
    await expect(pos.locator('.cart-lines')).toContainText('499.00');
    await shot(pos, 'prototype-menu');
    const kitchen = await context.newPage(); kitchen.on('pageerror', e => errors.push(e.message));
    await kitchen.goto(`${app.base}/rairock/kitchen`);
    await kitchen.getByRole('button', { name: 'Tap to start kitchen display' }).click();
    const itemButton = kitchen.getByRole('button', { name: /^1 Prototype meal \(Single\):/ });
    await itemButton.click(); await expect(itemButton).toContainText('Cooking');
    await itemButton.click(); await expect(itemButton).toContainText('Ready');
    await shot(kitchen, 'prototype-kitchen');
    await kitchen.getByRole('button', { name: new RegExp(`^1 ${portion.name}.*Waiting`) }).click();
    await kitchen.getByRole('button', { name: new RegExp(`^1 ${portion.name}.*Cooking`) }).click();
    await expect(kitchen.locator('.ticket')).toHaveCount(1);
    await expect(kitchen.locator('.ticket-actions')).toContainText('press Done');
    await expect(pos.locator('.pickup')).toHaveCount(0);
    await kitchen.getByRole('button', { name: 'Done', exact: true }).click();
    await expect(pos.getByRole('status', { name: 'Ready to collect from preparation stations' })).toContainText('Table 1');
    await expect(pos.locator('.pickup')).toContainText('650 g');
    await shot(pos, 'prototype-ready');
    await pos.getByRole('button', { name: 'Picked up' }).click();
    await expect(pos.locator('.pickup')).toHaveCount(0);
    await page.goto(`${app.base}/rairock/admin#live`);
    await expect(page.getByRole('heading', { name: 'Till today' })).toBeVisible();
    await expect(page.locator('.lp-tables')).toContainText('1 of 26 taken');
    await shot(page, 'prototype-live-panel');
    await page.goto(`${app.base}/rairock/admin#performance`);
    await expect(page.getByRole('heading', { name: 'Table heatmap' })).toBeVisible();
    await expect(page.locator('.th-headline')).toContainText('Table 1');
    await shot(page, 'prototype-table-heatmap');
    await page.goto(`${app.base}/rairock/admin#sales`);
    await page.locator('tr.receipt').filter({ hasText: String(sale.receipt_no) }).click();
    await page.getByRole('button', { name: 'Edit receipt', exact: true }).click();
    await expect(page.getByRole('dialog')).toContainText('650 g');
    await page.getByRole('button', { name: 'One more Prototype meal (Single)', exact: true }).click();
    await page.getByRole('button', { name: 'Save changes', exact: true }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    assert.equal((await request('/api/inventory')).find(i => i.id === stock.id).quantity, 9.5);
    await page.goto(`${app.base}/rairock/terminal/all`);
    await expect(page.locator('iframe')).toHaveCount(5);
    await expect(page.getByRole('heading', { name: 'General terminal' })).toBeVisible();
    await shot(page, 'prototype-terminal');
    assert.deepEqual(errors, []);
  } finally { await browser?.close(); await app.close(); }
});

test('tablet USB receipts and automatic kitchen printing preserve portions and do not replay after reload', { timeout: 90000 }, async () => {
  const app = await launch(); let browser;
  try {
    browser = await chromium.launch({ headless: true, ...(executablePath ? { executablePath } : {}) });
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, serviceWorkers: 'block' });
    await context.request.post(`${app.base}/rairock/api/login`, { data: { role: 'admin', secret: 'test-password' } });
    await context.addInitScript(() => {
      window.printedBytes = [];
      const device = { productName: 'Mock USB thermal', opened: false, configuration: { interfaces: [{ interfaceNumber: 0, claimed: true, alternate: { interfaceClass: 7, endpoints: [{ direction: 'out', type: 'bulk', endpointNumber: 1 }] } }] },
        async open() { this.opened = true; }, async claimInterface() {}, async transferOut(endpoint, bytes) { window.printedBytes.push(...bytes); return { status: 'ok', bytesWritten: bytes.length }; } };
      Object.defineProperty(navigator, 'usb', { configurable: true, value: { getDevices: async () => [device], requestDevice: async () => device } });
    });
    const page = await context.newPage();
    await page.goto(`${app.base}/rairock/pos`);
    await page.getByRole('button', { name: 'More', exact: true }).click();
    await page.getByRole('button', { name: 'Printer', exact: true }).click();
    await page.getByLabel('Print method', { exact: true }).selectOption('usb');
    await page.getByLabel('Print the RaiRock logo on orders').uncheck();
    await page.getByRole('button', { name: 'Connect', exact: true }).click();
    await page.getByRole('button', { name: 'Print a test order', exact: true }).click();
    await expect.poll(() => page.evaluate(() => String.fromCharCode(...window.printedBytes))).toContain('TEST');
    await page.getByRole('button', { name: 'Done', exact: true }).click();
    const kitchen = await context.newPage();
    await kitchen.goto(`${app.base}/rairock/kitchen`);
    await kitchen.getByRole('button', { name: 'Tap to start kitchen display' }).click();
    await kitchen.getByRole('button', { name: /^Printer/ }).click();
    await kitchen.getByLabel('Printer type', { exact: true }).selectOption('usb');
    await kitchen.getByLabel('Print every new order as it arrives').check();
    await kitchen.getByRole('button', { name: 'Connect', exact: true }).click();
    await kitchen.getByRole('button', { name: 'Done', exact: true }).click();
    const menu = (await (await context.request.get(`${app.base}/rairock/api/menu`)).json()).items;
    const portion = menu.find(m => m.pricing_mode === 'weight');
    const sale = await (await context.request.post(`${app.base}/rairock/api/orders`, { data: { clientId: 'kitchen-usb', table: { tableId: 2, guests: 2, seatedAt: new Date().toISOString() },
      items: [{ menuItemId: portion.id, qty: 1, manualPrice: true, unitPriceCents: 45000, weightValue: 650, weightUnit: 'g' }] } })).json();
    await expect.poll(() => kitchen.evaluate(() => String.fromCharCode(...window.printedBytes))).toContain('650 g');
    const output = await kitchen.evaluate(() => String.fromCharCode(...window.printedBytes));
    assert.match(output, /KITCHEN ORDER/); assert.ok(!output.includes('450.00'));
    await kitchen.reload();
    await kitchen.getByRole('button', { name: 'Tap to start kitchen display' }).click();
    await expect(kitchen.locator('.ticket')).toContainText('650 g');
    assert.equal(await kitchen.evaluate(() => window.printedBytes.length), 0);
    await context.request.post(`${app.base}/rairock/api/orders/${sale.id}/void`, { data: { reason: 'Test cancellation',expectedVersion:sale.version,operationId:crypto.randomUUID() } });
    await expect.poll(() => kitchen.evaluate(() => String.fromCharCode(...window.printedBytes))).toContain('CANCELLED');
    // Voided while the kitchen tablet was out of touch: it's told when it comes back, once.
    const printed = () => kitchen.evaluate(() => String.fromCharCode(...window.printedBytes));
    const second = await (await context.request.post(`${app.base}/rairock/api/orders`, { data: { clientId: 'kitchen-usb-2', table: { tableId: 3, guests: 2, seatedAt: new Date().toISOString() },
      items: [{ menuItemId: portion.id, qty: 1, manualPrice: true, unitPriceCents: 45000, weightValue: 700, weightUnit: 'g' }] } })).json();
    await expect.poll(printed).toContain('700 g');
    await expect(kitchen.locator('.kp-banner')).toHaveCount(0);
    await kitchen.goto('about:blank');
    await context.request.post(`${app.base}/rairock/api/orders/${second.id}/void`, { data: { reason: 'Test cancellation', expectedVersion: second.version, operationId: crypto.randomUUID() } });
    for (const slips of [1, 0]) {
      await kitchen.goto(`${app.base}/rairock/kitchen`);
      await kitchen.getByRole('button', { name: 'Tap to start kitchen display' }).click();
      if (slips) await expect.poll(printed).toContain('CANCELLED'); else await kitchen.waitForTimeout(1500);
      assert.equal((await printed()).split('CANCELLED').length - 1, slips);
    }
  } finally { await browser?.close(); await app.close(); }
});

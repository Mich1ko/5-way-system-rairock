import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium, expect } from '@playwright/test';
import { launch } from './support/server.mjs';

const executablePath = process.env.PLAYWRIGHT_EXECUTABLE_PATH;
// A Bluetooth printer in the page: what it prints lands in window.paper.
const fakePrinter = name => {
  window.paper = [];
  const channel = { uuid: '0000ae01-0000-1000-8000-00805f9b34fb', properties: { write: true }, writeValueWithResponse: async c => { if (window.jammed) throw new Error('no paper'); window.paper.push(...new Uint8Array(c.buffer ?? c)); } };
  const service = '0000ae30-0000-1000-8000-00805f9b34fb';
  const server = { getPrimaryService: async uuid => { if (uuid !== service) throw new Error('none'); return { getCharacteristics: async () => [channel], getCharacteristic: async () => channel }; } };
  const device = { id: name, name, addEventListener() {}, gatt: { connected: false, async connect() { this.connected = true; return server; }, disconnect() { this.connected = false; } } };
  Object.defineProperty(navigator, 'bluetooth', { configurable: true, value: { requestDevice: async () => device } });
};
const paper = page => page.evaluate(() => String.fromCharCode(...window.paper));

test('the printer strip on every tablet, and a waiter order on the kitchen printer another tablet holds', { timeout: 120000 }, async () => {
  const app = await launch(), browser = await chromium.launch({ headless: true, ...(executablePath ? { executablePath } : {}) });
  const open = async (role, printer, size = { width: 1280, height: 800 }) => {
    const context = await browser.newContext({ hasTouch: true, viewport: size, serviceWorkers: 'block' }), cookie = await app.login(role);
    await context.addCookies([{ name: cookie.split('=')[0], value: cookie.slice(cookie.indexOf('=') + 1), url: app.base }]);
    await context.addInitScript(fakePrinter, printer);
    const page = await context.newPage(); await page.goto(`${app.base}/rairock/${role}`);
    return { page, cookie, strip: page.getByRole('group', { name: 'Printers' }) };
  };
  const shot = async (page, name) => { if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}.png` }); };
  try {
    const till = await open('pos', 'Printer001'), waiter = await open('waiter', 'Printer002', { width: 600, height: 960 });
    await expect(till.strip).toContainText('This tablet'); await expect(till.strip).toContainText('Not connected · prints at the till');
    // The cashier links the till's printer from the strip.
    await till.strip.getByRole('button', { name: /^Cashier printer/ }).tap();
    const settings = till.page.getByRole('dialog', { name: 'Printers' });
    await settings.getByLabel('Print method').selectOption('ble');
    await expect(till.strip).toContainText('printer not linked');
    await settings.getByRole('button', { name: 'Connect', exact: true }).tap();
    await expect(till.strip).toContainText('Printer001');
    await settings.getByRole('button', { name: 'Done' }).tap();
    await expect(waiter.strip).toContainText('Till'); await expect(waiter.strip).toContainText('Printer001');
    // The waiter's tablet, next to the kitchen, takes the kitchen printer.
    await waiter.strip.getByRole('button', { name: /^Kitchen printer/ }).tap();
    const mine = waiter.page.getByRole('dialog', { name: 'Printers' });
    await mine.getByLabel('Kitchen slips print on').selectOption('ble');
    await expect(till.strip).toContainText('printer not linked');
    await mine.getByRole('button', { name: 'Connect', exact: true }).tap();
    await mine.getByRole('button', { name: 'Done' }).tap();
    await expect(till.strip).toContainText('Waiter tablet'); await expect(till.strip).toContainText('Printer002');
    await shot(till.page, 'till'); await shot(waiter.page, 'waiter');
    // A short screen has no room for the strip: the top bar has a button with both dots instead.
    await till.page.setViewportSize({ width: 800, height: 500 });
    await expect(till.strip).toBeHidden(); await shot(till.page, 'till-short');
    await till.page.getByRole('button', { name: 'Printers: Cashier linked, Kitchen linked' }).tap();
    await settings.getByRole('button', { name: 'Done' }).tap();
    await till.page.setViewportSize({ width: 1280, height: 800 });
    const box = await waiter.strip.boundingBox(); assert.ok(box.height <= 50, `one line, not ${box.height}px`);
    const food = (await app.request('/api/admin/menu', await app.login('admin'))).data.find(m => m.sends_to_kitchen && m.pricing_mode === 'fixed' && m.available !== 0);
    const order = n => app.request('/api/orders', waiter.cookie, { clientId: `strip-${n}`, deferredPayment: true, items: [{ menuItemId: food.id, qty: 2 }] });
    assert.equal((await order(1)).status, 201);
    await expect.poll(() => paper(waiter.page)).toContain('KITCHEN ORDER');
    assert.equal(await paper(till.page), '');
    // The till prints its own kitchen slips there too, once it's told to.
    await till.strip.getByRole('button', { name: /^Kitchen printer/ }).tap();
    await settings.getByLabel('Kitchen slips print on').selectOption('shared');
    await expect(settings).toContainText('On a waiter tablet'); await shot(till.page, 'till-settings');
    await settings.getByRole('button', { name: 'Print a test slip' }).tap();
    await expect.poll(() => paper(waiter.page)).toContain('kitchen printer works');
    assert.equal(await paper(till.page), '');
    await settings.getByRole('button', { name: 'Done' }).tap();
    // Out of paper there: the next order comes off the till's printer instead.
    await waiter.page.evaluate(() => { window.jammed = true; });
    assert.equal((await order(2)).status, 201);
    await expect.poll(() => paper(till.page), { timeout: 20000 }).toContain('KITCHEN ORDER');
    // The kitchen's own tablet takes the printer over.
    await waiter.page.context().close();
    await expect(till.strip).toContainText('Not connected · prints at the till');
    const kitchen = await open('kitchen', 'Printer003');
    await kitchen.page.locator('.start-overlay').tap();
    await expect(kitchen.strip).toContainText('This tablet');
    await kitchen.page.getByRole('button', { name: 'Connect printer', exact: true }).tap();
    await expect(till.strip).toContainText('Kitchen tablet'); await expect(till.strip).toContainText('Printer003');
    await shot(kitchen.page, 'kitchen');
  } finally { await browser.close(); await app.close(); }
});

test('after a reload the first tap anywhere links the Bluetooth printer again', { timeout: 60000 }, async () => {
  const app = await launch(), browser = await chromium.launch({ headless: true, ...(executablePath ? { executablePath } : {}) });
  try {
    const context = await browser.newContext({ hasTouch: true, viewport: { width: 1280, height: 800 }, serviceWorkers: 'block' }), cookie = await app.login('pos');
    await context.addCookies([{ name: cookie.split('=')[0], value: cookie.slice(cookie.indexOf('=') + 1), url: app.base }]);
    await context.addInitScript(fakePrinter, 'Printer001');
    await context.addInitScript(() => { localStorage.setItem('5way.rairock.printerMode', 'ble'); localStorage.setItem('5way.rairock.blePrinter', 'Printer001'); });
    const page = await context.newPage(); await page.goto(`${app.base}/rairock/pos`);
    const strip = page.getByRole('group', { name: 'Printers' });
    await expect(strip).toContainText('printer not linked');
    await page.getByRole('button', { name: 'Menu', exact: true }).tap();
    await expect(strip).toContainText('Printer001');
  } finally { await browser.close(); await app.close(); }
});

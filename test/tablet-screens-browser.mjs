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
const profiles = [[1280,620],[1067,540],[1024,552],[960,540],[800,1160],[600,960],[600,800],[768,1024],[820,1180],[834,1194],[1024,1366],[1024,600],[1180,820],[1194,834],[1366,1024],[1440,900]];

async function fixedFrame(page, label) {
  await page.evaluate(() => document.fonts.ready);
  const frame = await page.evaluate(() => ({
    width: innerWidth, height: innerHeight,
    pageWidth: document.documentElement.scrollWidth,
    pageHeight: document.documentElement.scrollHeight,
  }));
  assert(frame.pageWidth <= frame.width + 1 && frame.pageHeight <= frame.height + 1, `${label}: screen must stay fixed: ${JSON.stringify(frame)}`);
}

async function screenshot(page, name) {
  if (!process.env.RAIROCK_SCREENSHOT_DIR) return;
  fs.mkdirSync(process.env.RAIROCK_SCREENSHOT_DIR, { recursive: true });
  await page.screenshot({ path: path.join(process.env.RAIROCK_SCREENSHOT_DIR, name + '.png') });
}

async function cardsDoNotOverlap(page, selector) {
  const overlapping = await page.locator(selector).evaluateAll(elements => {
    const boxes = elements.map(el => el.getBoundingClientRect());
    return boxes.some((a, i) => boxes.slice(i + 1).some(b =>
      Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 &&
      Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1));
  });
  assert.equal(overlapping, false, `${selector}: cards must not cover each other`);
}

test('tablet: tables, POS, waiter, kitchen, inventory and every admin page keep a fixed screen', { timeout: 300000 }, async () => {
  const app = await launch(); let browser;
  try {
    browser = await chromium.launch({ headless: true, ...(executablePath ? { executablePath } : {}) });
    const context = await browser.newContext({ hasTouch: true, isMobile: true, deviceScaleFactor: 1, viewport: { width: 1024, height: 552 }, serviceWorkers: 'block' });
    await context.request.post(`${app.base}/rairock/api/login`, { data: { role: 'admin', secret: 'test-password' } });
    const tables = await (await context.request.get(`${app.base}/rairock/api/tables`)).json();
    const menu = (await (await context.request.get(`${app.base}/rairock/api/menu`)).json()).items;
    const meals = menu.filter(item => item.pricing_mode === 'fixed' && item.sends_to_kitchen).slice(0, 12);
    for (let i = 0; i < 12; i++) {
      const response = await context.request.post(`${app.base}/rairock/api/orders`, { data: {
        clientId: `tablet-screen-${i}`,
        table: { tableId: tables[0].id, guests: 2, seatedAt: new Date().toISOString() },
        items: (i===11?menu.filter(item=>item.prep_station==='none'&&/beer|liquor/i.test(item.category)).slice(0,3):meals).map(item => ({ menuItemId: item.id, qty: 1 })),
      } });
      assert(response.ok(), await response.text());
    }
    for (let i = 0; i < 20; i++) await context.request.post(`${app.base}/rairock/api/inventory/items`, {
      data: { operationId: `tablet-stock-${i}`, name: `Tablet stock ${i} fresh seafood delivery`, unit: 'kg', quantity: 12, threshold: 15 },
    });
    const page = await context.newPage(), errors = [];
    page.on('pageerror', error => errors.push(error.message));
    for (const [width, height] of profiles) {
      await page.setViewportSize({ width, height });
      const size = `${width}x${height}`;
      await page.goto(`${app.base}/rairock/pos`);
      await page.locator('.seats-view .fm-table').first().waitFor();
      await page.getByRole('button',{name:'Fit map',exact:true}).tap();
      await fixedFrame(page, `table map ${size}`);
      const seats = await page.locator('.seats-view').evaluate(el => ({ height: el.clientHeight, content: el.scrollHeight }));
      assert(seats.content <= seats.height + 1, `table map must fit without scrolling ${size}: ${JSON.stringify(seats)}`);
      for (const table of await page.locator('.seats-view .fm-table').all()) await expect(table).toBeInViewport({ ratio: 1 });
      await page.getByRole('button', { name: new RegExp(`^${tables[0].name}, .*occupied`) }).tap();
      await expect(page.getByRole('dialog', { name: new RegExp(`^Bill out.*${tables[0].name}$`) })).toBeVisible();
      await expect(page.locator('.bill-orders')).toBeVisible();
      await page.getByRole('button', { name: 'Add an order', exact: true }).scrollIntoViewIfNeeded();
      await expect(page.getByRole('button', { name: 'Add an order', exact: true })).toBeInViewport({ ratio: 1 });
      await expect(page.getByRole('button', { name: /Finish bill out.*free table/ })).toBeInViewport({ ratio: 1 });
      await screenshot(page, `tables-occupied-${size}`);
      await page.getByRole('dialog').getByRole('button', { name: 'Close', exact: true }).tap();
      await page.getByRole('button', { name: new RegExp(`^${tables[1].name}, .*free$`) }).tap();
      const confirmation = page.getByRole('button', { name: `Yes, ${tables[1].name}`, exact: true });
      await expect(confirmation).toBeInViewport({ ratio: 1 });
      await confirmation.tap();
      await page.locator('.menu-item').first().waitFor();
      await fixedFrame(page, `POS menu ${size}`);
      await expect(page.getByRole('searchbox', { name: 'Search the menu' })).toBeInViewport({ ratio: 1 });
      await expect(page.getByRole('button', { name: /Next: (Send order|Pay & print)/ })).toBeInViewport({ ratio: 1 });
      await screenshot(page, `pos-menu-${size}`);
      for (const view of ['Receipts', 'Today']) {
        await page.getByRole('button', { name: view, exact: true }).tap();
        await page.locator(view === 'Receipts' ? '.receipt-card' : '.today .tiles').first().waitFor();
        await fixedFrame(page, `POS ${view} ${size}`);
        await screenshot(page, `pos-${view.toLowerCase()}-${size}`);
      }
      await page.goto(`${app.base}/rairock/waiter`);
      await page.locator('.seats-view').waitFor();
      await fixedFrame(page,`waiter tables ${size}`);
      await expect(page.getByRole('button',{name:'Takeout · no table',exact:true})).toBeInViewport({ratio:.99});
      await screenshot(page,`waiter-tables-${size}`);
      await page.getByRole('button',{name:'Takeout · no table',exact:true}).tap();
      await page.locator('.menu-item').first().waitFor();
      await fixedFrame(page,`waiter menu ${size}`);
      await screenshot(page,`waiter-menu-${size}`);
      await page.goto(`${app.base}/rairock/kitchen`);
      await page.locator('.start-overlay').tap();
      await page.locator('.ticket').first().waitFor();
      await fixedFrame(page, `kitchen ${size}`);
      await cardsDoNotOverlap(page, '.ticket');
      await expect(page.locator('.ticket').first().getByRole('button', { name: 'Start all', exact: true })).toBeInViewport({ ratio: 1 });
      await screenshot(page, `kitchen-fixed-${size}`);
      await page.goto(`${app.base}/rairock/inventory`);
      await page.locator('.stock-item').first().waitFor();
      await fixedFrame(page, `inventory ${size}`);
      await cardsDoNotOverlap(page, '.stock-item');
      await expect(page.getByRole('button', { name: '+ Add item', exact: true })).toBeInViewport({ ratio: 1 });
      await page.locator('.stock-list').evaluate(el => { el.scrollTop = el.scrollHeight; });
      await expect(page.getByPlaceholder('Find an item')).toBeInViewport({ ratio: 1 });
      await screenshot(page, `inventory-fixed-${size}`);
      await page.goto(`${app.base}/rairock/admin`);
      await page.locator('.kpi-dashboard[aria-busy=false]').waitFor();
      for (const section of ['Overview', 'Sales & receipts', 'Trends & events', 'Tables & menu', 'Inventory', 'Staff & access']) {
        await page.getByRole('navigation', { name: 'Admin pages' }).getByRole('link', { name: section, exact: false }).tap();
        await fixedFrame(page, `admin ${section} ${size}`);
        await page.locator('main.admin').evaluate(el => { el.scrollTop = el.scrollHeight; });
        await expect(page.getByRole('navigation', { name: 'Admin pages' }).getByRole('link', { name: section, exact: false })).toBeInViewport({ ratio: .99 });
        await expect(page.locator('.topbar')).toBeInViewport({ ratio: 1 });
        if (section === 'Tables & menu') {
          await page.locator('main.admin').evaluate(el => { el.scrollTop = 0; });
          await page.getByRole('button', { name: new RegExp(`^${tables[1].name},`) }).tap();
          await expect(page.getByRole('textbox', { name: 'Table name', exact: true })).toBeVisible();
          await screenshot(page, `admin-table-edit-${size}`);
          await expect(page.getByRole('button', { name: 'Add table', exact: true }), size).toBeInViewport({ ratio: 1 });
          await expect(page.locator('.tables-admin').getByRole('button', { name: 'Save', exact: true })).toBeInViewport({ ratio: 1 });
        }
        await screenshot(page, `admin-${section.split(' ')[0].toLowerCase()}-${size}`);
      }
    }
    assert.deepEqual(errors, []);
  } finally { await browser?.close(); await app.close(); }
});

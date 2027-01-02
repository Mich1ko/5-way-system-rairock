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
const touch = { hasTouch: true, isMobile: true, deviceScaleFactor: 2,
  userAgent: 'Mozilla/5.0 (Linux; Android 15; Redmi Pad 2) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36' };
const profiles = [[1280, 800], [800, 1280], [1280, 720], [800, 1160], [1067, 600], [667, 1067]];

async function fits(page, width, label) {
  await page.evaluate(() => document.fonts.ready);
  const overflow = await page.evaluate(() => ({ page: document.documentElement.scrollWidth, viewport: innerWidth,
    clipped: [...document.querySelectorAll('.pos-head button,.pos-head .station-name,.pos-cart button')].filter(el => {
      const r = el.getBoundingClientRect(), p = el.closest('.pos-head,.pos-cart').getBoundingClientRect();
      return r.width && (r.left < p.left - 1 || r.right > p.right + 1);
    }).map(el => el.textContent) }));
  assert(overflow.page <= width + 1 && overflow.viewport <= width + 1, `${label}: horizontal overflow ${JSON.stringify(overflow)}`);
  assert.deepEqual(overflow.clipped, [], `${label}: clipped controls`);
}
async function shot(page, name) {
  if (!process.env.RAIROCK_SCREENSHOT_DIR) return;
  fs.mkdirSync(process.env.RAIROCK_SCREENSHOT_DIR, { recursive: true });
  await page.screenshot({ path: path.join(process.env.RAIROCK_SCREENSHOT_DIR, name + '.png') });
}

async function paymentStep(page) {
  await page.getByRole('button',{name:'Next: Pay & print',exact:true}).click();
  await page.getByRole('button',{name:'Yes, lock it in',exact:true}).click();
}

test('Redmi Pad: portrait steps fill the screen and checkout fits without scrolling after rotation', { timeout: 90000 }, async () => {
  const app = await launch({ typedPrices: true }); let browser;
  try {
    browser = await chromium.launch({ headless: true, ...(executablePath ? { executablePath } : {}) });
    const context = await browser.newContext({ ...touch, viewport: { width: 800, height: 1280 }, serviceWorkers: 'block' });
    await context.request.post(`${app.base}/rairock/api/login`, { data: { role: 'admin', secret: 'test-password' } });
    const menu = (await (await context.request.get(`${app.base}/rairock/api/menu`)).json()).items;
    const item = menu.find(item => item.pricing_mode === 'fixed' && item.available);
    const page = await context.newPage();
    await page.goto(`${app.base}/rairock/pos`);
    for (const [width, height] of [[800, 1280], [800, 1160], [667, 1067], [600, 960]]) {
      await page.setViewportSize({ width, height });
      await page.locator('.seats-view').waitFor();
      const bounds = await page.locator('.pos-main').boundingBox();
      assert(Math.abs(bounds.height - height) <= 1, `seats should use all ${height}px, got ${bounds.height}`);
      await fits(page, width, 'full-height seats');
    }
    await page.getByRole('button', { name: /Takeout.*no table/ }).tap();
    await page.getByRole('searchbox', { name: 'Search the menu' }).fill(item.name);
    await page.locator('.menu-item').filter({ has: page.locator('.name', { hasText: item.name }) }).first().tap();
    for (const [width, height] of [[800, 1280], [667, 1067], [600, 960]]) {
      await page.setViewportSize({ width, height });
      const cart = await page.locator('.pos-cart').boundingBox();
      const menu = await page.locator('.menu-layout').boundingBox();
      assert(cart.y + cart.height <= height + 1, 'cart must fit inside the tablet viewport');
      assert(menu.height >= height * .35, 'menu must retain usable height');
      await expect(page.getByRole('button', { name: 'Next: Pay & print', exact: false })).toBeInViewport();
      await fits(page, width, 'portrait order');
    }
    // A long order may scroll within its receipt, but must not displace payment.
    for (const extra of menu.filter(candidate => candidate.pricing_mode === 'fixed' && candidate.available && candidate.id !== item.id).slice(0, 11)) {
      await page.getByRole('searchbox', { name: 'Search the menu' }).fill(extra.name);
      await page.locator('.menu-item').filter({ has: page.locator('.name', { hasText: extra.name }) }).first().tap();
    }
    await paymentStep(page);
    for (const [width, height] of [[800, 1280], [800, 1160], [667, 1067], [600, 960], [1280, 800], [1280, 620], [1138, 600], [1067, 600], [1067, 540], [1024, 552], [960, 540], [800, 560], [1280, 420]]) {
      await page.setViewportSize({ width, height });
      const main = await page.locator('.pos-main').boundingBox();
      assert(Math.abs(main.height - height) <= 1, 'payment must use the full viewport height');
      await page.locator('.pay-view').evaluate(el => { el.scrollTop = 0; });
      const payment = await page.locator('.pay-view').boundingBox();
      const summary = await page.locator('.pay-summary').boundingBox();
      assert(summary.y >= payment.y - 1, 'payment heading must be reachable at the top of the scroll area');
      const complete = page.getByRole('button', { name: 'Complete sale', exact: true });
      if (height >= 500) {
        const layout = await page.evaluate(() => {
          const workspace = document.querySelector('.pay-view');
          const panel = document.querySelector('.pay-panel');
          const controls = [...panel.querySelectorAll('button,input,.change-row')].filter(el => el.getClientRects().length).map(el => {
            const r = el.getBoundingClientRect();
            return { name: el.textContent || el.getAttribute('aria-label'), touchTarget: el.matches('button,input'), top: r.top, bottom: r.bottom, height: r.height };
          });
          return { scrollHeight: workspace.scrollHeight, clientHeight: workspace.clientHeight, documentHeight: document.documentElement.scrollHeight, controls };
        });
        assert(layout.scrollHeight <= layout.clientHeight + 1, `checkout must not scroll at ${width}x${height}: ${JSON.stringify(layout)}`);
        assert(layout.documentHeight <= height + 1, 'the page must stay fixed to the viewport');
        assert(layout.controls.every(control => control.top >= payment.y && control.bottom <= height + 1), `all cash controls must fit at ${width}x${height}: ${JSON.stringify(layout.controls)}`);
        assert(layout.controls.filter(control => control.touchTarget).every(control => control.height >= 44), 'payment touch targets must stay usable');
        const targets = await page.locator('.pay-panel button,.pay-panel input').evaluateAll(elements => elements.map(el => {
          const r = el.getBoundingClientRect();
          return { left: r.left, right: r.right, top: r.top, bottom: r.bottom };
        }));
        assert(!targets.some((a, i) => targets.slice(i + 1).some(b =>
          Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 &&
          Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1)), `cash controls must not overlap at ${width}x${height}`);
      } else {
        // An on-screen keyboard can leave too little room for all touch targets.
        await complete.scrollIntoViewIfNeeded();
      }
      await expect(complete).toBeInViewport({ ratio: 1 });
      await fits(page, width, 'payment after resize');
      await shot(page, `flexible-payment-${width}x${height}`);
    }
  } finally { await browser?.close(); await app.close(); }
});

test('Redmi Pad: all five screens, populated orders, dialogs, rotation and keyboard-sized viewports', { timeout: 180000 }, async () => {
  const app = await launch({ typedPrices: true }); let browser;
  try {
    browser = await chromium.launch({ headless: true, ...(executablePath ? { executablePath } : {}) });
    const context = await browser.newContext({ ...touch, viewport: { width: 1280, height: 800 }, serviceWorkers: 'block' });
    await context.request.post(`${app.base}/rairock/api/login`, { data: { role: 'admin', secret: 'test-password' } });
    const menu = (await (await context.request.get(`${app.base}/rairock/api/menu`)).json()).items;
    await context.request.post(`${app.base}/rairock/api/orders`, { data: { clientId: 'tablet-populated-cashier',
      items: menu.filter(i => i.pricing_mode === 'fixed' && i.prep_station === 'kitchen').slice(0, 9).map(i => ({ menuItemId: i.id, qty: 1 })) } });
    for (let i = 0; i < 6; i++) await context.request.post(`${app.base}/rairock/api/inventory/items`, {
      data: { operationId: `tablet-stock-${i}`, name: `Fresh seafood delivery - tuna belly and whole fish batch ${i}`, unit: 'kg', quantity: 12.5, threshold: 15 } });
    const page = await context.newPage(), errors = [], failures = [];
    page.on('pageerror', e => errors.push(e.message));
    page.on('response', r => { if (r.status() >= 400) failures.push(`${r.status()} ${r.url()}`); });
    for (const [width, height] of profiles) {
      await page.setViewportSize({ width, height });
      for (const [role, selector] of [['pos', '.menu-item'], ['waiter', '.menu-item'], ['kitchen', '.ticket'], ['inventory', '.stock-item'], ['admin', '.admin .tiles']]) {
        await page.goto(`${app.base}/rairock/${role}`);
        if(role==='pos'||role==='waiter')await page.getByRole('button',{name:'Takeout · no table',exact:true}).tap();
        if(role==='admin')await page.getByRole('link',{name:'Sales & receipts',exact:false}).click();
        await page.locator(selector).first().waitFor();
        await fits(page, width, `${role} ${width}x${height}`);
        if (width === 1280 || width === 800) await shot(page, `${role}-${width}x${height}`);
        if (role === 'pos') {
          await page.getByRole('button', { name: 'Receipts', exact: true }).tap();
          await page.locator('.receipt-card').first().getByRole('button', { name: 'Edit', exact: true }).tap();
          await expect(page.locator('.cart-line')).toHaveCount(9);
          await fits(page, width, `populated ${role} ${width}x${height}`);
          await page.getByRole('button', { name: 'Cancel', exact: true }).tap();
          await page.getByRole('searchbox', { name: 'Search the menu' }).fill('Grilled Pompano');
          await page.getByRole('button', { name: /^Grilled Pompano,/ }).tap();
          const sheet = page.getByRole('dialog', { name: 'Weight / price' });
          await expect(sheet).toBeVisible();
          const bounds = await sheet.boundingBox();
          assert(bounds.x >= 0 && bounds.x + bounds.width <= width + 1 && bounds.y >= 0 && bounds.y + bounds.height <= height + 1);
          await expect(sheet.getByRole('radio', { name: 'kg', exact: true })).toBeVisible();
          await shot(page, `portion-${role}-${width}x${height}`);
          await sheet.getByRole('button', { name: 'Cancel', exact: true }).tap();
          await page.getByRole('button', { name: 'More', exact: true }).tap();
          await page.getByRole('button', { name: 'Printer', exact: true }).tap();
          await page.getByRole('button', { name: 'Done', exact: true }).tap();
          // Only the owner adds dishes, from Admin → Tables & menu.
          await page.getByRole('button', { name: 'More', exact: true }).tap();
          await expect(page.getByRole('button', { name: '+ New item', exact: true })).toHaveCount(0);
          await page.keyboard.press('Escape');
        }
      }
    }
    await page.goto(`${app.base}/rairock/pos`);
    await page.getByRole('button',{name:'Takeout · no table',exact:true}).tap();
    await page.getByRole('searchbox', { name: 'Search the menu' }).fill('Grilled Pompano');
    await page.getByRole('button', { name: /^Grilled Pompano,/ }).tap();
    // Rotation while entering a portion, then a viewport reduced for the keyboard.
    await page.getByLabel('Weight', { exact: true }).fill('650');
    await page.getByRole('radio', { name: 'g', exact: true }).check();
    for (const [width, height] of [[800, 1280], [1280, 800], [1280, 420], [800, 560]]) {
      await page.setViewportSize({ width, height });
      await page.getByLabel('Final portion price').fill('600');
      await page.getByRole('button', { name: 'Add portion', exact: true }).scrollIntoViewIfNeeded();
      await expect(page.getByRole('button', { name: 'Add portion', exact: true })).toBeInViewport();
      await fits(page, width, `portion keyboard ${width}x${height}`);
    }
    await page.getByRole('button', { name: 'Add portion', exact: true }).tap();
    await page.setViewportSize({ width: 800, height: 1280 });
    await expect(page.locator('.cart-line')).toContainText('600.00');
    assert.deepEqual(errors, []); assert.deepEqual(failures, []);
  } finally { await browser?.close(); await app.close(); }
});

test('Redmi Pad: touch checkout, live kitchen, edits, voids, stock, reports, calendar and staff', { timeout: 180000 }, async () => {
  const app = await launch({ typedPrices: true }); let browser;
  try {
    browser = await chromium.launch({ headless: true, ...(executablePath ? { executablePath } : {}) });
    for (const [width, height] of [[1280, 800], [800, 1280]]) {
      const context = await browser.newContext({ ...touch, viewport: { width, height }, serviceWorkers: 'block' });
      const page = await context.newPage(), errors = [];
      page.on('pageerror', e => errors.push(e.message));
      await page.goto(`${app.base}/rairock/pos`);
      await page.getByLabel('PIN', { exact: true }).fill('5678');
      await page.getByRole('button', { name: 'Open', exact: true }).tap();
      await page.getByRole('button',{name:'Takeout · no table',exact:true}).tap();
      await page.locator('.menu-item').first().waitFor();
      const kitchenContext = await browser.newContext({ ...touch, viewport: { width, height }, serviceWorkers: 'block' });
      await kitchenContext.request.post(`${app.base}/rairock/api/login`, { data: { role: 'kitchen', secret: '8765' } });
      const kitchen = await kitchenContext.newPage();
      await kitchen.goto(`${app.base}/rairock/kitchen`);
      await kitchen.locator('.start-overlay').tap();
      await page.getByRole('searchbox', { name: 'Search the menu' }).fill('Grilled Pompano');
      await page.getByRole('button', { name: /^Grilled Pompano,/ }).tap();
      await page.getByLabel('Weight', { exact: true }).fill('650');
      await page.getByRole('radio', { name: 'g', exact: true }).check();
      await page.getByLabel('Final portion price').fill('450');
      await page.getByRole('button', { name: 'Add portion', exact: true }).tap();
      await paymentStep(page);
    await page.getByRole('button', { name: 'Exact', exact: true }).tap();
      await page.getByRole('button', { name: 'Complete sale', exact: true }).tap();
      await page.getByRole('button',{name:'No',exact:true}).tap();
      await expect(page.locator('.status').first()).toContainText('Order #');
      await fits(page, width, 'after checkout');
      await expect(kitchen.locator('.ticket')).toContainText('650 g');
      await kitchen.getByRole('button', { name: 'Start all', exact: true }).tap();
      await kitchen.getByRole('button', { name: 'Done', exact: true }).tap();
      await expect(kitchen.locator('.ticket')).toHaveCount(0);
      // Receipt printing layout at both supported widths, without opening native UI.
      for (const paper of ['58', '80']) {
        await page.getByRole('button', { name: 'More', exact: true }).tap();
        await page.getByRole('button', { name: 'Printer', exact: true }).tap();
        await page.getByLabel('Paper width').selectOption(paper);
        await page.getByRole('button', { name: 'Done', exact: true }).tap();
        await page.emulateMedia({ media: 'print' });
        await expect(page.locator('.print-receipt')).toBeVisible();
        await expect(page.locator('.print-receipt')).toContainText('650 g');
        assert((await page.locator('.print-receipt').boundingBox()).width < 310);
        await page.emulateMedia({ media: 'screen' });
      }
      await page.getByRole('button', { name: 'Receipts', exact: true }).tap();
      const receipt = page.locator('.receipt-card:not(.voided)').first();
      await receipt.getByRole('button', { name: 'Edit', exact: true }).tap();
      await page.getByRole('button', { name: 'Weight / price', exact: true }).tap();
      await page.getByLabel('Final portion price').fill('460');
      await page.getByRole('button', { name: 'Save portion', exact: true }).tap();
      await page.getByRole('button', { name: 'Save changes', exact: true }).tap();
      await expect(page.locator('.status').first()).toContainText('Collect');
      await page.getByRole('button', { name: 'Receipts', exact: true }).tap();
      await receipt.getByRole('button', { name: 'Void', exact: true }).tap();
      await page.getByLabel('Reason', { exact: true }).fill('Tablet check');
      await page.getByRole('button', { name: 'Void receipt', exact: true }).tap();
      await expect(page.locator('.receipt-card.voided')).toHaveCount(width === 1280 ? 1 : 2);
      await context.request.post(`${app.base}/rairock/api/login`, { data: { role: 'admin', secret: 'test-password' } });
      await page.goto(`${app.base}/rairock/inventory`);
      await page.getByRole('button', { name: '+ Add item', exact: true }).tap();
      const name = `Tablet test fresh tuna ${width}`;
      await page.getByLabel('Name', { exact: true }).fill(name);
      await page.getByLabel('Unit', { exact: true }).fill('kg');
      await page.getByLabel('In stock now').fill('10');
      await page.getByLabel('Reorder when below').fill('5');
      await page.getByRole('button', { name: 'Add item', exact: true }).tap();
      for (const [kind, amount, expected] of [['IN · Received', '2', '12,000 g'], ['OUT · Used', '8', '4,000 g'], ['RS · Count', '3', '3,000 g']]) {
        await page.getByRole('button', { name: new RegExp(name) }).tap();
        await page.locator('.stock-kinds label').filter({ hasText: kind }).tap();
        await page.locator('.stock-amount input').fill(amount);
        await page.locator('.stock-amount select').selectOption('kg');
        if (kind !== 'IN · Received') await page.getByLabel('Reason', { exact: true }).fill('Tablet check');
        await page.getByRole('button', { name: 'Save movement', exact: true }).tap();
        await expect(page.getByRole('button', { name: new RegExp(name) }).locator('.si-qty')).toContainText(expected);
      }
      await page.goto(`${app.base}/rairock/admin`);
      await page.getByRole('link',{name:'Sales & receipts',exact:false}).click();
      await page.locator('.admin .tiles').first().waitFor();
      await fits(page, width, 'admin reports');
      await page.getByRole('link',{name:'Trends & events',exact:false}).click();
      for (const unit of ['Week', 'Month', 'Year', 'Full calendar']) {
        await page.getByRole('button', { name: unit, exact: true }).tap();
        if (unit === 'Full calendar') await expect(page.locator('.fc-month')).toHaveCount(12);
        else await page.locator('.chart-bars').waitFor();
        await fits(page, width, `admin ${unit}`);
      }
      await page.locator('.fc-months').scrollIntoViewIfNeeded();
      await shot(page, `admin-calendar-${width}`);
      await page.getByRole('button', { name: 'Add an event', exact: true }).tap();
      await page.getByLabel('Event name').fill('Tablet compatibility check');
      await page.getByLabel('From', { exact: true }).fill(`${new Date().getFullYear()}-10-20`);
      await page.getByLabel('To', { exact: true }).fill(`${new Date().getFullYear()}-10-21`);
      await page.getByRole('button', { name: 'Add event', exact: true }).tap();
      await expect(page.locator('.events-block')).toContainText('Tablet compatibility check');
      await page.getByRole('link',{name:'Staff & access',exact:false}).click();
      await page.getByPlaceholder('New staff name').fill(`Tablet staff ${width}`);
      await page.locator('.staff-form').getByRole('button', { name: 'Add', exact: true }).tap();
      const staff = page.locator('.security tr').filter({ hasText: `Tablet staff ${width}` });
      await staff.getByRole('button', { name: 'Face ID setup' }).tap();
      await expect(page.locator('.toast')).toContainText('setup code');
      await page.locator('.shared-pin-row').first().getByRole('button', { name: 'Change PIN' }).tap();
      await expect(page.getByRole('dialog', { name: / PIN$/ })).toBeVisible();
      await page.getByRole('button', { name: 'Cancel', exact: true }).tap();
      assert.deepEqual(errors, []);
      await context.close(); await kitchenContext.close();
    }
  } finally { await browser?.close(); await app.close(); }
});

test('Redmi Pad: every role signs in, installed app allows rotation, and offline reload syncs once', { timeout: 120000 }, async () => {
  const app = await launch({ typedPrices: true }); let browser;
  try {
    browser = await chromium.launch({ headless: true, ...(executablePath ? { executablePath } : {}) });
    for (const role of ['pos', 'waiter', 'kitchen', 'inventory', 'admin']) {
      const context = await browser.newContext({ ...touch, viewport: { width: 800, height: 1280 }, serviceWorkers: 'block' });
      const page = await context.newPage();
      await page.goto(`${app.base}/rairock/${role}`);
      await fits(page, 800, `${role} login`);
      await page.getByLabel(role === 'admin' ? 'Password' : 'PIN', { exact: true }).fill(role === 'admin' ? 'test-password' : role === 'kitchen' ? '8765' : '5678');
      await page.getByRole('button', { name: 'Open', exact: true }).tap();
      await page.waitForURL(`**/rairock/${role}`);
      if(role==='pos'||role==='waiter')await page.getByRole('button',{name:'Takeout · no table',exact:true}).tap();
      await expect(page.locator(['pos','waiter'].includes(role) ? '.menu-item' : role === 'admin' ? '.admin' : role === 'kitchen' ? '.kitchen-page' : '.stock').first()).toBeVisible({ timeout: 10000 });
      const manifest = await (await context.request.get(`${app.base}/rairock/${role}.webmanifest`)).json();
      assert.equal(manifest.orientation, 'any');
      await context.close();
    }
    const context = await browser.newContext({ ...touch, viewport: { width: 800, height: 1280 } });
    await context.request.post(`${app.base}/rairock/api/login`, { data: { role: 'pos', secret: '5678' } });
    const page = await context.newPage();
    await page.goto(`${app.base}/rairock/pos`);
    await page.getByRole('button',{name:'Takeout · no table',exact:true}).tap();
    await page.locator('.menu-item').first().waitFor();
    await page.evaluate(async () => {
      await navigator.serviceWorker.ready;
      if (!navigator.serviceWorker.controller) await new Promise(resolve => navigator.serviceWorker.addEventListener('controllerchange', resolve, { once: true }));
    });
    await expect.poll(() => page.evaluate(async () => (await caches.keys()).length)).toBeGreaterThan(0);
    await context.setOffline(true);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.getByRole('button',{name:'Takeout · no table',exact:true}).tap();
    await page.getByRole('searchbox', { name: 'Search the menu' }).fill('Grilled Pompano');
    await page.getByRole('button', { name: /^Grilled Pompano,/ }).tap();
    await page.getByLabel('Weight', { exact: true }).fill('650');
    await page.getByRole('radio', { name: 'g', exact: true }).check();
    await page.getByLabel('Final portion price').fill('625.50');
    await page.getByRole('button', { name: 'Add portion', exact: true }).tap();
    await paymentStep(page);
    await page.getByRole('button', { name: 'Exact', exact: true }).tap();
    await page.getByRole('button', { name: 'Complete sale', exact: true }).tap();
    // The sale waits for the server (stock is checked there) and keeps its exact details.
    await expect(page.getByRole('dialog', { name: 'Checkout awaiting confirmation' })).toBeVisible();
    // Reload again: the waiting sale must survive losing the page state.
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.getByRole('button', { name: 'Takeout - 1 items', exact: true }).tap();
    await expect(page.getByRole('dialog', { name: 'Checkout awaiting confirmation' })).toBeVisible();
    await context.setOffline(false);
    await expect(page.locator('.badge.live')).toBeAttached({ timeout: 15000 });
    await page.getByRole('button', { name: 'Check and finish checkout', exact: true }).tap();
    await page.getByRole('button',{name:'No',exact:true}).tap();
    await expect.poll(async () => (await (await context.request.get(`${app.base}/rairock/api/pos/today`)).json()).orders.length, { timeout: 30000 }).toBe(1);
    await expect(page.getByText('Resume unfinished order', { exact: true })).toHaveCount(0);
    const result = await (await context.request.get(`${app.base}/rairock/api/pos/today`)).json();
    assert.equal(result.orders[0].total_cents, 62550);
    await context.close();
  } finally { await browser?.close(); await app.close(); }
});

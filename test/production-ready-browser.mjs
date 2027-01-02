import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import { chromium, expect } from '@playwright/test';
import { launch } from './support/server.mjs';

// The tablet side of what a full review found: lost answers, busy printers, poor wifi and the on-screen keyboard.
const executablePath = process.env.PLAYWRIGHT_EXECUTABLE_PATH ?? ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Google/Chrome/Application/chrome.exe'].find((file) => fs.existsSync(file));
// A USB printer that keeps what it printed. window.hold = true leaves it hanging, like one out of paper.
const usbPrinter = () => {
  window.printed = ''; window.hold = false;
  const device = { productName: 'Mock USB thermal', opened: false, configuration: { interfaces: [{ interfaceNumber: 0, claimed: true, alternate: { interfaceClass: 7, endpoints: [{ direction: 'out', type: 'bulk', endpointNumber: 1 }] } }] },
    async open() { if (window.unplugged) throw new Error('Printer is off'); this.opened = true; }, async close() { this.opened = false; }, async claimInterface() {},
    async transferOut(_, bytes) { if (window.unplugged) throw new Error('Printer is off'); if (window.hold) await new Promise(() => {}); await new Promise((r) => setTimeout(r, window.slow ?? 0)); window.printed += String.fromCharCode(...bytes); return { status: 'ok' }; } };
  Object.defineProperty(navigator, 'usb', { configurable: true, value: { getDevices: async () => [device], requestDevice: async () => device } });
};
async function screen(run, { role = 'pos', store = {}, ...options } = {}) {
  const app = await launch(); let browser;
  try {
    const owner = await app.login('admin'), pos = await app.login('pos');
    const dish = async (name, priceCents = 10000, extra = {}) => (await app.request('/api/menu/requests', owner, { name, category: 'Seafood', priceCents, sendsToKitchen: true, ...extra })).data;
    let n = 0;
    const order = async (items, table, extra = {}) => { const r = await app.request('/api/orders', pos, { clientId: `made-${++n}`, deferredPayment: true, items, ...(table ? { table: { guests: 2, ...table } } : {}), ...extra }); assert.equal(r.status, 201, JSON.stringify(r.data)); return r.data; };
    const fish = await dish('Review fish');
    browser = await chromium.launch({ headless: true, ...(executablePath ? { executablePath } : {}) });
    const context = await browser.newContext({ hasTouch: true, isMobile: true, viewport: { width: 1280, height: 800 }, serviceWorkers: 'block', ...options });
    if (role) await context.request.post(`${app.base}/rairock/api/login`, { data: { role, secret: role === 'kitchen' ? '8765' : '5678' } });
    await context.addInitScript(usbPrinter);
    await context.addInitScript((values) => { window.prints = 0; window.print = () => { window.prints++; }; for (const [key, value] of Object.entries(values)) if (localStorage.getItem(key) === null) localStorage.setItem(key, value); }, store);
    const page = await context.newPage(), errors = []; page.on('pageerror', (e) => errors.push(e.message));
    const open = async () => {
      await page.goto(`${app.base}/rairock/${role}`);
      if (role === 'kitchen') await page.getByRole('button', { name: 'Tap to start kitchen display' }).tap();
      else await page.getByRole('heading', { name: 'Where are the customers sitting?' }).waitFor();
    };
    const button = (name) => page.getByRole('button', { name, exact: true });
    await run({ app, browser, context, page, open, owner, pos, dish, order, fish, button });
    assert.deepEqual(errors, []);
  } finally { await browser?.close(); await app.close(); }
}
const key = (name) => `5way.rairock.${name}`;
async function counterSale({ page, button }, name = 'Review fish') {
  await page.getByRole('button', { name: /Takeout.*no table/ }).tap();
  await page.getByLabel('Search the menu').fill(name); await page.locator('.menu-item').first().tap();
  await button('Next: Pay & print').tap(); await button('Yes, lock it in').tap(); await button('Exact').tap();
}

test('a sale whose answer was lost stays saved when its question is closed, and is still only one sale', { timeout: 90000 }, () => screen(async (s) => {
  const { app, page, open, button, owner } = s; await open(); await counterSale(s);
  await page.route('**/api/orders', async (route) => { await route.fetch(); await route.abort(); }); // it reached the server; the answer didn't come back
  await button('Complete sale').tap();
  const dialog = page.getByRole('dialog', { name: 'Checkout awaiting confirmation' });
  await expect(dialog).toBeVisible(); await page.keyboard.press('Escape'); await expect(dialog).toHaveCount(0);
  await expect(page.getByText('A sale is still waiting to be confirmed', { exact: false })).toBeVisible();
  await page.reload(); await page.unroute('**/api/orders');
  await page.getByRole('button', { name: /Takeout - 1 items/ }).tap();
  await expect(dialog).toBeVisible(); await button('Check and finish checkout').tap();
  await expect(page.getByText(/Order #\d+ saved/)).toBeVisible();
  assert.equal((await app.request('/api/admin/day', owner)).data.summary.order_count, 1);
}));

test('a price changed during the sale is shown before the money is taken', { timeout: 90000 }, () => screen(async (s) => {
  const { app, page, open, button, owner, fish } = s; await open(); await counterSale(s);
  await page.route('**/api/menu?*', (route) => route.abort()); // this till hasn't heard yet
  const row = (await app.request('/api/admin/menu', owner)).data.find((i) => i.id === fish.id);
  assert.equal((await app.request(`/api/admin/menu/${fish.id}`, owner, { expectedVersion: row.version, name: row.name, category: row.category, priceCents: 12500, pricingMode: 'fixed', sendsToKitchen: true }, 'PATCH')).status, 200);
  await button('Complete sale').tap();
  await expect(page.locator('.pos-cart .grand').last()).toHaveText('₱125.00');
  await expect(page.getByText(/A price changed: this order now comes to/).first()).toBeVisible();
  await button('Next: Pay & print').tap(); await button('Yes, lock it in').tap(); await button('Exact').tap(); await button('Complete sale').tap();
  await expect(page.getByText(/Order #\d+ saved/)).toBeVisible();
  assert.equal((await app.request('/api/admin/day', owner)).data.summary.gross_cents, 12500);
}));

test('prints wait for each other: none is lost, a double tap is one, and a stuck printer lets go', { timeout: 120000 }, () => screen(async ({ page, open, button, order, fish }) => {
  const seatedAt = new Date().toISOString();
  for (const tableId of [1, 2]) await order([{ menuItemId: fish.id, qty: tableId }], { tableId, seatedAt });
  await open();
  const bill = (n) => page.getByRole('dialog', { name: `Bill out · Table ${n}`, exact: true });
  const openBill = (n) => page.getByRole('button', { name: new RegExp(`^Table ${n}, .*occupied`) }).tap();
  const printed = () => page.evaluate(() => window.printed), count = async (text) => (await printed()).split(text).length - 1;
  await page.evaluate(() => { window.slow = 1500; });
  await openBill(1); await bill(1).getByRole('button', { name: 'Print bill' }).evaluate((el) => { el.click(); el.click(); });
  await bill(1).getByRole('button', { name: 'Close', exact: true }).tap();
  await openBill(2); await bill(2).getByRole('button', { name: 'Exact', exact: true }).tap();
  await bill(2).getByRole('button', { name: 'Pay & print receipt', exact: true }).tap(); // the bill for Table 1 is still printing
  await expect(bill(2)).toHaveCount(0);
  await expect.poll(() => count('Table 2'), { timeout: 15000 }).toBe(1); assert.equal(await count('BILL - UNPAID'), 1);
  // Out of paper: the print stops after a while and says so; the next one prints once it's mended.
  await page.evaluate(() => { window.slow = 0; window.hold = true; window.printed = ''; });
  await openBill(1); await bill(1).getByRole('button', { name: 'Print bill' }).tap();
  const problem = page.getByRole('dialog', { name: 'Printing needs attention' });
  await expect(problem).toContainText('stopped taking the print', { timeout: 25000 });
  await page.evaluate(() => { window.hold = false; });
  await problem.getByRole('button', { name: 'Retry print' }).tap();
  await expect.poll(() => count('BILL - UNPAID')).toBe(1); await expect(problem).toHaveCount(0);
}, { store: { [key('printerMode')]: 'usb', [key('printLogo')]: 'false', [key('kitchenSlip')]: 'never' } }));

test('joined tables: a payment taken offline is found from either table and sent once', { timeout: 120000 }, () => screen(async ({ app, context, page, open, button, order, fish, pos, owner }) => {
  const seatedAt = new Date().toISOString();
  for (const tableId of [1, 2]) await order([{ menuItemId: fish.id, qty: 1 }], { tableId, seatedAt });
  assert.equal((await app.request('/api/tables/1/join', pos, { tableIds: [2] })).status, 200);
  await open(); const dialog = page.getByRole('dialog', { name: /^Bill out · Table 1 \+ Table 2/ });
  const table = (n) => page.getByRole('button', { name: new RegExp(`^Table ${n}, .*occupied`) }).tap();
  await expect(page.getByRole('button', { name: /^Table 2, .*occupied/ })).toBeVisible();
  await context.setOffline(true);
  await table(1); await dialog.getByRole('button', { name: 'Exact', exact: true }).tap(); await dialog.getByRole('button', { name: 'Pay & print receipt', exact: true }).tap();
  await expect(dialog).toHaveCount(0);
  await table(2); await expect(dialog).toContainText('without a connection'); await expect(dialog.getByRole('button', { name: 'Pay & print receipt', exact: true })).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Close', exact: true }).tap();
  await context.setOffline(false);
  await expect(page.getByRole('button', { name: /^Table 2, .*free$/ })).toBeVisible({ timeout: 45000 });
  assert.equal((await app.request('/api/admin/day', owner)).data.summary.gross_cents, 20000);
}));

test('kitchen: nothing is missed or brought back by a slow answer, and called-off food is said on paper', { timeout: 150000 }, () => screen(async ({ app, page, open, order, dish, fish, pos }) => {
  const beer = await dish('Review beer', 9000, { sendsToKitchen: false, prepStation: 'none' }), seatedAt = new Date().toISOString();
  const first = await order([{ menuItemId: fish.id, qty: 1 }, { menuItemId: beer.id, qty: 1 }], { tableId: 1, seatedAt });
  await open(); const ticket = (o) => page.locator('.ticket').filter({ hasText: `#${o.receipt_label}` });
  await expect(ticket(first)).toBeVisible();
  // The list answers slowly; an order that comes in meanwhile stays, and one finished meanwhile stays away.
  let hold = true; const waiting = [];
  await page.route('**/api/kitchen/tickets?*', async (route) => { const response = await route.fetch(); if (hold) await new Promise((r) => waiting.push(r)); await route.fulfill({ response }); });
  const asked = page.waitForRequest('**/api/kitchen/tickets?*', { timeout: 40000 }); await asked;
  await expect.poll(() => waiting.length).toBe(1);
  const second = await order([{ menuItemId: fish.id, qty: 1 }], { tableId: 2, seatedAt }); await expect(ticket(second)).toBeVisible();
  hold = false; waiting.forEach((r) => r()); await page.waitForTimeout(500);
  await expect(ticket(second)).toBeVisible(); await page.unroute('**/api/kitchen/tickets?*');
  await expect.poll(() => page.evaluate(() => window.printed)).toContain('Table 2');
  // Taking the food off an order altogether: the ticket leaves the screen, and a slip tells the cooks.
  await page.evaluate(() => { window.printed = ''; });
  const beerLine = first.items.find((i) => i.menu_item_id === beer.id);
  assert.equal((await app.request(`/api/orders/${first.id}`, pos, { items: [{ id: beerLine.id, menuItemId: beer.id, qty: 1 }] }, 'PATCH')).status, 200);
  await expect(ticket(first)).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => window.printed)).toMatch(/CANCELLED[\s\S]*Review fish/);
  // The printer is off while tickets come and go: only what the kitchen still has to make prints afterwards.
  await page.evaluate(() => { window.unplugged = true; window.printed = ''; });
  const third = await order([{ menuItemId: fish.id, qty: 3 }], { tableId: 3, seatedAt }), fourth = await order([{ menuItemId: fish.id, qty: 4 }], { tableId: 4, seatedAt });
  await expect(page.locator('.kp-banner')).toContainText('2 tickets didn’t print');
  await ticket(third).locator('.ticket-item').tap(); await expect(ticket(third).locator('.ticket-item')).toContainText('Cooking');
  await ticket(third).getByRole('button', { name: 'Done', exact: true }).tap(); await expect(ticket(third)).toHaveCount(0);
  await expect(page.locator('.kp-banner')).toContainText('1 ticket didn’t print');
  await page.evaluate(() => { window.unplugged = false; });
  await page.getByRole('button', { name: 'Connect printer & print' }).tap();
  await expect.poll(() => page.evaluate(() => window.printed)).toContain('Table 4');
  assert(!(await page.evaluate(() => window.printed)).includes('Table 3')); assert(fourth.id);
}, { role: 'kitchen', store: { [key('kitchenPrint')]: JSON.stringify({ on: true, method: 'usb', paper: '58', cut: false, since: '2026-01-01T00:00:00.000Z' }) } }));

test('kitchen: orders placed while its connection was down appear and ring when it is back', { timeout: 120000 }, () => screen(async ({ context, page, open, order, fish }) => {
  await page.addInitScript(() => { window.rings = 0; const start = AudioScheduledSourceNode.prototype.start; AudioScheduledSourceNode.prototype.start = function (...a) { window.rings++; return start.apply(this, a); }; });
  await open(); await expect(page.locator('.kitchen-page .badge.live')).toBeAttached(); await page.waitForTimeout(500);
  await context.setOffline(true); await expect(page.locator('.kitchen-page > .offline-banner')).toBeVisible({ timeout: 30000 });
  await order([{ menuItemId: fish.id, qty: 1 }], { tableId: 1, seatedAt: new Date().toISOString() });
  const before = await page.evaluate(() => window.rings);
  await context.setOffline(false);
  await expect(page.locator('.ticket')).toHaveCount(1, { timeout: 20000 });
  await expect.poll(() => page.evaluate(() => window.rings)).toBeGreaterThan(before);
}, { role: 'kitchen' }));

test('signing in on a tablet: Done on the on-screen keyboard signs in, and Open stays in sight', { timeout: 60000 }, () => screen(async ({ app, page }) => {
  for (const [width, height] of [[1024, 768], [1024, 552], [800, 1280]]) {
    await page.setViewportSize({ width, height }); await page.goto(`${app.base}/rairock/login?role=pos`);
    await page.getByLabel('PIN').tap(); await expect(page.locator('.screen-keyboard')).toBeVisible(); await page.waitForTimeout(400);
    const open = await page.getByRole('button', { name: 'Open', exact: true }).boundingBox(), board = await page.locator('.screen-keyboard').boundingBox();
    assert(open.y >= 0 && open.y + open.height <= board.y + 1, `Open is behind the keyboard at ${width}x${height}`);
  }
  for (const digit of '5678') await page.locator('.screen-keyboard').getByRole('button', { name: digit, exact: true }).tap();
  await page.locator('.screen-keyboard').getByRole('button', { name: 'Enter', exact: true }).tap();
  await page.getByRole('heading', { name: 'Where are the customers sitting?' }).waitFor();
}, { role: null }));

test('a tablet left open hears about an update, and never reloads by itself', { timeout: 60000 }, () => screen(async ({ app, page, open }) => {
  const real = (await app.request('/api/version')).data.client; assert.match(real, /^index-.+\.js$/);
  await open(); await page.waitForTimeout(500); await expect(page.getByText('An update is ready.')).toHaveCount(0);
  await page.route('**/api/version', (route) => route.fulfill({ json: { restartNeeded: false, client: 'index-next.js' } }));
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(page.getByText('An update is ready.')).toBeVisible();
  await page.unroute('**/api/version'); await page.getByRole('button', { name: 'Reload', exact: true }).tap();
  await page.getByRole('heading', { name: 'Where are the customers sitting?' }).waitFor();
}));

test('the notes kept for each change are let go once it is saved', { timeout: 60000 }, () => screen(async ({ page, open }) => {
  await open();
  assert.equal(await page.evaluate(() => Object.keys(localStorage).filter((k) => k.includes('inventory.write:')).length), 0);
}, { store: Object.fromEntries(Array.from({ length: 320 }, (_, n) => [key(`inventory.write:{"n":${n}}`), `id-${n}`])) }));

test('the copy kept for a lost connection is whole, whichever screen was opened first', { timeout: 60000 }, () => screen(async ({ page, open }) => {
  await open(); await page.evaluate(() => navigator.serviceWorker.ready.then(() => {})); await page.reload();
  await page.getByRole('heading', { name: 'Where are the customers sitting?' }).waitFor();
  await expect.poll(() => page.evaluate(async () => {
    const cache = await caches.open((await caches.keys())[0]), shell = await (await cache.match('/rairock/terminal'))?.text() ?? '';
    const files = [...shell.matchAll(/"(\/assets\/[^"]+)"/g)].map((m) => m[1]);
    return files.length > 1 && (await Promise.all(files.map((f) => cache.match(f)))).every(Boolean) && !!(await cache.match('/rairock/pos'));
  })).toBe(true);
}, { serviceWorkers: 'allow' }));

const board = (page) => page.locator('.screen-keyboard');
const press = async (page, keys) => { for (const k of keys) await board(page).getByRole('button', { name: k, exact: true }).tap(); };
// Stands between the tablet and the server: ok, 502 (the host's own page while the server restarts) or hang (wifi without internet).
async function through(app) {
  const target = new URL(app.base), state = { mode: 'ok' };
  const proxy = http.createServer((req, res) => {
    if (state.mode === '502') { res.writeHead(502, { 'Content-Type': req.url.includes('/api/') ? 'application/json' : 'text/html' }); return res.end(req.url.includes('/api/') ? '{"status":"error","code":502,"message":"Application failed to respond"}' : '<h1>Application failed to respond</h1>'); }
    if (state.mode === 'hang') return;
    const up = http.request({ host: target.hostname, port: target.port, path: req.url, method: req.method, headers: req.headers }, (r) => { res.writeHead(r.statusCode, r.headers); r.pipe(res); });
    up.on('error', () => res.destroy()); req.pipe(up);
  });
  await new Promise((r) => proxy.listen(0, '127.0.0.1', r));
  return { state, base: `http://127.0.0.1:${proxy.address().port}`, close: () => { proxy.closeAllConnections(); proxy.close(); } };
}
const signInAt = (context, base, role = 'pos') => context.request.post(`${base}/rairock/api/login`, { data: { role, secret: role === 'kitchen' ? '8765' : '5678' } });
const seats = (page) => page.getByRole('heading', { name: 'Where are the customers sitting?' }).waitFor();

test('the number pad replaces a highlighted quantity instead of adding to it', { timeout: 60000 }, () => screen(async ({ page, open, button }) => {
  await open(); await page.getByRole('button', { name: /Takeout.*no table/ }).tap(); await page.locator('.menu-item').filter({ hasText: 'Review fish' }).first().tap();
  const quantity = page.getByRole('button', { name: 'Set quantity for Review fish' }), box = page.getByLabel('Item quantity');
  await quantity.tap(); await expect(board(page)).toBeVisible(); await page.waitForTimeout(150);
  await press(page, ['3']); await expect(box).toHaveValue('3');
  await press(page, ['2']); await expect(box).toHaveValue('32'); await press(page, ['Delete']); await expect(box).toHaveValue('3');
  await button('Save quantity').tap(); await expect(quantity).toHaveText('3');
  await quantity.tap(); await page.waitForTimeout(150); await press(page, ['Delete']); await expect(box).toHaveValue(''); await press(page, ['1', '2']); await expect(box).toHaveValue('12');
  await button('Save quantity').tap(); await expect(quantity).toHaveText('12');
}));

test('an order nobody paid yet can be changed or cancelled at the till, from the bill or the unpaid list', { timeout: 90000 }, () => screen(async ({ app, page, open, button, order, fish, owner }) => {
  const made = await order([{ menuItemId: fish.id, qty: 1 }], { tableId: 1, seatedAt: new Date().toISOString() }), waiting = await order([{ menuItemId: fish.id, qty: 1 }]);
  const status = async (o) => (await app.request(`/api/orders/${o.id}`, owner)).data;
  await open(); await page.getByRole('button', { name: /^Table 1, .*occupied/ }).tap();
  await button(`Edit order #${made.receipt_label}`).tap();
  await expect(page.locator('.edit-banner')).toContainText('Table 1 · not paid yet');
  await page.locator('.cart-line').getByRole('button', { name: '+', exact: true }).tap(); await button('Save changes').tap();
  await expect(page.locator('.seats-view .status').first()).toContainText('now ₱200.00, not paid yet');
  assert.equal((await status(made)).total_cents, 20000);
  await page.getByRole('button', { name: /^Table 1, .*occupied/ }).tap(); await button(`Cancel order #${made.receipt_label}`).tap();
  const dialog = page.getByRole('dialog', { name: `Cancel order #${made.receipt_label}` });
  await expect(dialog).toContainText('nothing to give back'); await dialog.getByRole('button', { name: 'Customer changed their mind' }).tap(); await dialog.getByRole('button', { name: 'Cancel order', exact: true }).tap();
  await expect(page.getByRole('button', { name: /^Table 1, .*free$/ })).toBeVisible();
  assert.equal((await status(made)).status, 'cancelled');
  await button('Unpaid orders (1)').tap(); await button(`Edit order #${waiting.receipt_label}`).tap();
  await expect(page.locator('.edit-banner')).toContainText('Takeout · not paid yet'); await button('Cancel').tap(); await seats(page);
  await button('Unpaid orders (1)').tap(); await button(`Cancel order #${waiting.receipt_label}`).tap(); await page.getByLabel('Reason').fill('Left'); await page.getByRole('dialog').getByRole('button', { name: 'Cancel order', exact: true }).tap();
  await expect(page.getByRole('button', { name: /^Unpaid orders/ })).toHaveCount(0);
}));

test('a sale waiting to be confirmed never holds up the next customer', { timeout: 90000 }, () => screen(async (s) => {
  const { app, context, page, open, button, owner } = s, dialog = page.getByRole('dialog', { name: 'Checkout awaiting confirmation' });
  await open(); await context.setOffline(true);
  for (let n = 0; n < 2; n++) { await counterSale(s); await button('Complete sale').tap(); await expect(dialog).toBeVisible(); await button('Set aside, serve the next customer').tap(); await expect(dialog).toHaveCount(0); }
  await context.setOffline(false);
  const waiting = page.getByRole('button', { name: /Takeout - 1 items/ }); await expect(waiting).toHaveCount(2);
  for (let left = 1; left >= 0; left--) { await waiting.first().tap(); await button('Check and finish checkout').tap(); await expect(dialog).toHaveCount(0); await button('No').tap(); await expect(waiting).toHaveCount(left); }
  assert.equal((await app.request('/api/admin/day', owner)).data.summary.order_count, 2);
}));

test('two tabs, or the cashier and waiter side by side, never erase each other’s orders', { timeout: 90000 }, () => screen(async (s) => {
  const { app, context, page, open } = s; await signInAt(context, app.base, 'waiter');
  await open(); const second = await context.newPage(), waiter = await context.newPage();
  await second.goto(`${app.base}/rairock/pos`); await waiter.goto(`${app.base}/rairock/waiter`); await seats(second); await seats(waiter);
  const start = async (p, qty) => { await p.getByRole('button', { name: /Takeout.*no table/ }).tap(); for (let n = 0; n < qty; n++) await p.locator('.menu-item').filter({ hasText: 'Review fish' }).first().tap(); };
  await start(page, 1); await start(waiter, 3);
  await second.getByRole('button', { name: 'Tables', exact: true }).tap(); await expect(second.getByRole('button', { name: 'Takeout - 1 items' })).toBeVisible();
  await second.getByRole('button', { name: /^Table 5,/ }).tap(); await second.getByRole('button', { name: 'Yes, Table 5' }).tap(); for (let n = 0; n < 2; n++) await second.locator('.menu-item').filter({ hasText: 'Review fish' }).first().tap();
  await page.locator('.menu-item').filter({ hasText: 'Review fish' }).first().tap();
  await page.reload(); await seats(page);
  await expect(page.getByRole('button', { name: 'Takeout - 2 items' })).toBeVisible(); await expect(page.getByRole('button', { name: 'Table 5 - 2 items' })).toBeVisible();
  await waiter.reload(); await seats(waiter); await expect(waiter.getByRole('button', { name: 'Takeout - 3 items' })).toBeVisible(); await expect(waiter.getByRole('button', { name: /Table 5 -/ })).toHaveCount(0);
}));

test('one tab’s finished sale leaves the other tab’s order alone, and no copy of itself behind', { timeout: 90000 }, () => screen(async (s) => {
  const { app, context, page, open, button, owner } = s; await open();
  const second = await context.newPage(); await second.goto(`${app.base}/rairock/pos`); await seats(second);
  const takeout = (p) => p.getByRole('button', { name: /Takeout.*no table/ }).tap(), add = (p) => p.locator('.menu-item').filter({ hasText: 'Review fish' }).first().tap();
  const saved = () => page.evaluate((k) => Object.entries(JSON.parse(localStorage.getItem(k) ?? '{}').entries ?? {}).map(([name, d]) => [name, d.clientId, Object.values(d.cart).reduce((n, l) => n + l.qty, 0)]), key('drafts.cashier.v1'));
  await takeout(page); await takeout(second); // both start before either has anything in it
  await add(page); await expect.poll(async () => (await saved()).length).toBe(1); await add(second); await expect.poll(async () => (await saved()).length).toBe(2);
  await add(second); await add(page); await expect.poll(async () => (await saved()).map((d) => d[2])).toEqual(expect.arrayContaining([2, 2]));
  await add(second); await expect.poll(async () => (await saved()).map((d) => d[2]).sort()).toEqual([2, 3]);
  await button('Next: Pay & print').tap(); await button('Yes, lock it in').tap(); await button('Exact').tap(); await button('Complete sale').tap();
  await expect(page.getByText(/Order #\d+ saved/)).toBeVisible();
  await expect.poll(async () => (await saved()).map((d) => d[2])).toEqual([3]);
  await second.reload(); await seats(second); await expect(second.getByRole('button', { name: /^Takeout - \d+ items/ })).toHaveCount(1);
  assert.equal((await app.request('/api/admin/day', owner)).data.summary.order_count, 1);
}));

test('a staff code nobody typed while checking a sale never says the sale wasn’t sent', { timeout: 90000 }, () => screen(async (s) => {
  const { app, page, open, button, owner } = s, dialog = page.getByRole('dialog', { name: 'Checkout awaiting confirmation' }); await open(); await counterSale(s);
  await page.route('**/api/orders', async (route) => { await route.fetch(); await route.abort(); });
  await button('Complete sale').tap(); await expect(dialog).toBeVisible(); await page.unroute('**/api/orders');
  await page.route('**/api/orders', (route) => route.fulfill({ status: 403, json: { error: 'Enter your staff code to ring up an order', needsCode: true, action: 'ring up an order' } }));
  await button('Check and finish checkout').tap(); await page.getByRole('dialog', { name: 'Staff code' }).getByRole('button', { name: 'Cancel' }).tap();
  await expect(dialog).toContainText('Still not confirmed'); await page.unroute('**/api/orders');
  await button('Check and finish checkout').tap(); await expect(page.getByText(/Order #\d+ saved/)).toBeVisible();
  assert.equal((await app.request('/api/admin/day', owner)).data.summary.order_count, 1);
}));

test('the cashier’s Stock tab: the code box and Open stock stay above the number pad, and Done opens it', { timeout: 90000 }, () => screen(async ({ app, page, open, button, owner }) => {
  assert.equal((await app.request('/api/admin/staff', owner, { name: 'Cora', role: 'pos', code: '4321' })).status, 201);
  await open(); await page.getByRole('button', { name: /^More/ }).tap(); await page.getByRole('button', { name: 'Stock (staff code)', exact: true }).tap(); const box = page.getByLabel('Your staff code');
  for (const [width, height] of [[1280, 800], [1024, 600], [960, 540], [800, 1280]]) {
    await page.setViewportSize({ width, height }); await box.blur(); await box.tap(); await expect(board(page)).toBeVisible(); await page.waitForTimeout(400);
    const top = (await board(page).boundingBox()).y;
    for (const part of [box, button('Open stock')]) { await part.scrollIntoViewIfNeeded(); const b = await part.boundingBox(); assert(b.y >= 0 && b.y + b.height <= top + 1, `hidden at ${width}x${height}`); }
  }
  await press(page, ['4', '3', '2', '1', 'Enter']); await expect(page.getByText('Stock changes are recorded as Cora')).toBeVisible();
}));

test('a message from the owner closes without a connection, and stays marked new', { timeout: 60000 }, () => screen(async ({ app, context, page, open, owner }) => {
  await open(); assert.equal((await app.request('/api/admin/messages', owner, { to: 'pos', body: 'No more squid today' })).status, 201);
  const popup = page.getByRole('dialog', { name: /From Owner/ }); await expect(popup).toContainText('No more squid today');
  await context.setOffline(true); await popup.getByRole('button', { name: 'Seen' }).tap(); await expect(popup).toHaveCount(0);
  await page.waitForTimeout(500); await expect(popup).toHaveCount(0); await expect(page.getByRole('button', { name: 'Messages and chat, 1 new' })).toBeVisible();
}));

test('kitchen: what the tablet printed is told to the server after a reload too', { timeout: 60000 }, () => screen(async ({ page, open, order, fish }) => {
  const told = []; let up = false;
  await page.route('**/api/kitchen/printer?*', (route) => route.fulfill({ json: { available: false, name: null, failed: 0, error: null } }));
  await page.route('**/api/kitchen/printed', (route) => { if (!up) return route.abort(); told.push(...route.request().postDataJSON().tickets); return route.continue(); });
  await open(); const made = await order([{ menuItemId: fish.id, qty: 1 }], { tableId: 1, seatedAt: new Date().toISOString() });
  await expect.poll(() => page.evaluate(() => window.printed)).toContain('Table 1');
  up = true; await page.reload(); await expect.poll(() => told, { timeout: 10000 }).toContain(`order:${made.id}.${made.client_id}:0`);
}, { role: 'kitchen', store: { [key('kitchenPrint')]: JSON.stringify({ on: true, method: 'usb', paper: '58', cut: false, since: '2026-01-01T00:00:00.000Z' }) } }));

test('while the server restarts the till stays open, and a table’s payment sends by itself afterwards', { timeout: 120000 }, () => screen(async ({ app, context, page, order, fish, owner }) => {
  await order([{ menuItemId: fish.id, qty: 1 }], { tableId: 1, seatedAt: new Date().toISOString() });
  const link = await through(app);
  try {
    await signInAt(context, link.base); await page.goto(`${link.base}/rairock/pos`); await seats(page);
    await page.evaluate(() => navigator.serviceWorker.ready.then(() => {})); await page.reload(); await seats(page); await page.waitForTimeout(1000);
    await page.getByRole('button', { name: /^Table 1, .*occupied/ }).tap(); const dialog = page.getByRole('dialog', { name: /^Bill out · Table 1/ });
    await dialog.getByRole('button', { name: 'Exact', exact: true }).tap(); link.state.mode = '502';
    await dialog.getByRole('button', { name: 'Pay & print receipt', exact: true }).tap(); await expect(dialog).toHaveCount(0);
    await page.reload(); await expect(page.getByText('Application failed to respond')).toHaveCount(0); await seats(page);
    link.state.mode = 'ok';
    await expect.poll(async () => (await app.request('/api/admin/day', owner)).data.summary.gross_cents, { timeout: 60000 }).toBe(10000);
    // Wifi without internet: signing out still leaves the till.
    link.state.mode = 'hang'; await page.getByRole('button', { name: /^More/ }).tap(); await page.getByRole('button', { name: 'Log out', exact: true }).tap();
    await page.waitForURL(/\/login/, { timeout: 20000, waitUntil: 'commit' });
  } finally { link.close(); }
}, { serviceWorkers: 'allow' }));

test('kitchen: the tablet and the laptop never both print a ticket', { timeout: 90000 }, () => screen(async ({ page, open, order, fish }) => {
  let laptop = false; const told = [];
  await page.route('**/api/kitchen/printer?*', (route) => route.fulfill({ json: { available: laptop, name: laptop ? 'Laptop kitchen printer' : null, failed: 0, error: null } }));
  page.on('request', (r) => { if (r.url().endsWith('/api/kitchen/printed')) told.push(...r.postDataJSON().tickets); });
  await open(); const make = (tableId) => order([{ menuItemId: fish.id, qty: 1 }], { tableId, seatedAt: new Date().toISOString() }), printed = () => page.evaluate(() => window.printed);
  const first = await make(1); await expect.poll(printed).toContain('Table 1');
  await expect.poll(() => told).toEqual([`order:${first.id}.${first.client_id}:0`]);
  laptop = true; await make(2); await expect(page.locator('.ticket')).toHaveCount(2); await page.waitForTimeout(1500);
  assert(!(await printed()).includes('Table 2'), 'the laptop came back moments ago: it prints this one');
  laptop = false; await page.evaluate(() => { window.unplugged = true; }); await make(3); await expect(page.locator('.kp-banner')).toContainText('1 ticket didn’t print');
  laptop = true; await make(4); await expect(page.locator('.kp-banner')).toHaveCount(0);
}, { role: 'kitchen', store: { [key('kitchenPrint')]: JSON.stringify({ on: true, method: 'usb', paper: '58', cut: false, since: '2026-01-01T00:00:00.000Z' }) } }));

test('with the on-screen keyboard open, Complete sale and the box being typed in stay in sight', { timeout: 120000 }, () => screen(async (s) => {
  const { app, context, page, open, button } = s; await open(); await counterSale(s);
  await page.getByRole('button', { name: 'Card', exact: true }).tap(); const reference = page.getByLabel('Card approval / reference number');
  for (const [width, height] of [[1280, 800], [1024, 768], [1024, 600], [800, 1280], [768, 1024]]) {
    await page.setViewportSize({ width, height }); await page.locator('.pay-panel').tap({ position: { x: 2, y: 2 } }); await reference.tap(); await expect(board(page)).toBeVisible(); await page.waitForTimeout(400);
    const top = (await board(page).boundingBox()).y, box = await reference.boundingBox(), sale = button('Complete sale');
    assert(box.y >= 0 && box.y + box.height <= top + 1, `the reference box is hidden at ${width}x${height}`);
    await sale.scrollIntoViewIfNeeded(); const done = await sale.boundingBox();
    assert(done.y >= 0 && done.y + done.height <= top + 1, `Complete sale is hidden at ${width}x${height}`);
    const after = await reference.boundingBox(); assert(after.y + after.height <= done.y + 1, `they overlap at ${width}x${height}`);
    await page.screenshot({ path: `${process.env.SHOTS ?? 'node_modules/.cache'}/card-${width}x${height}.png` }).catch(() => {});
  }
  await press(page, ['a', 'b']); await sale(page).tap(); await expect(page.getByText(/Order #\d+ saved/)).toBeVisible();
  await signInAt(context, app.base, 'inventory'); await page.setViewportSize({ width: 1024, height: 768 }); await page.goto(`${app.base}/rairock/inventory`);
  await page.getByPlaceholder('Find an item').first().tap(); await expect(board(page)).toBeVisible(); await page.waitForTimeout(300);
  const end = await page.locator('.inventory-page').boundingBox(), top = (await board(page).boundingBox()).y; assert(end.y + end.height <= top + 1, 'the inventory page ends above the keyboard');
}));
const sale = (page) => page.getByRole('button', { name: 'Complete sale', exact: true });

test('a change to an order can’t be saved twice or walked away from while it’s being sent', { timeout: 90000 }, () => screen(async ({ app, page, open, button, order, fish, owner }) => {
  const made = await order([{ menuItemId: fish.id, qty: 1 }], { tableId: 1, seatedAt: new Date().toISOString() }); let sent = 0, go; const held = new Promise((r) => { go = r; });
  await page.route(`**/api/orders/${made.id}`, async (route) => { if (route.request().method() !== 'PATCH') return route.continue(); sent++; await held; return route.continue(); });
  await open(); await page.getByRole('button', { name: /^Table 1, .*occupied/ }).tap(); await button(`Edit order #${made.receipt_label}`).tap();
  await page.locator('.cart-line').getByRole('button', { name: '+', exact: true }).tap();
  await button('Save changes').evaluate((b) => { b.click(); b.click(); });
  await expect(page.locator('.edit-buttons .btn.primary')).toHaveText('Saving…'); await expect(page.locator('.pos-cart')).toHaveAttribute('inert', ''); go();
  await expect(page.locator('.seats-view .status').first()).toContainText('now ₱200.00, not paid yet'); assert.equal(sent, 1);
  assert.equal((await app.request(`/api/orders/${made.id}`, owner)).data.total_cents, 20000);
}));

test('the bill says when an order for that table isn’t confirmed yet', { timeout: 90000 }, () => screen(async ({ page, open, button, order, fish }) => {
  await order([{ menuItemId: fish.id, qty: 1 }], { tableId: 1, seatedAt: new Date().toISOString() });
  await open(); const table = () => page.getByRole('button', { name: /^Table 1, .*occupied/ }).tap(), bill = page.getByRole('dialog', { name: /^Bill out · Table 1/ });
  await table(); await expect(bill.getByRole('button', { name: 'Print bill' })).toBeVisible(); await expect(bill).not.toContainText('waiting to be confirmed');
  await bill.getByRole('button', { name: 'Add an order' }).tap(); await button('Yes, add on to Table 1').tap();
  await page.locator('.menu-item').filter({ hasText: 'Review fish' }).first().tap(); await page.route('**/api/orders', (route) => route.abort());
  await button('Next: Send order').tap(); await button('Yes, send to Table 1').tap();
  await expect(page.getByRole('dialog', { name: 'Checkout awaiting confirmation' })).toBeVisible(); await button('Set aside, serve the next customer').tap();
  await table(); await expect(bill.getByRole('alert')).toContainText('An order for this table is still waiting to be confirmed');
}));

test('a payment for an order already paid on another screen ends there, and says so', { timeout: 90000 }, () => screen(async ({ app, page, open, button, order, fish, pos }) => {
  const made = await order([{ menuItemId: fish.id, qty: 1 }]);
  await open(); await button('Unpaid orders (1)').tap(); await page.getByRole('dialog').getByRole('button', { name: /Pay|Open|Collect/ }).first().tap();
  await page.route('**/api/pos/unpaid?*', (route) => route.abort());
  const paid = await app.request('/api/pos/pay-completed', pos, { orderClientId: made.client_id, clientId: 'elsewhere', paymentMethod: 'cash', cashTenderedCents: 10000, expectedTotalCents: 10000 }); assert.equal(paid.status, 200);
  await button('Pay & print').tap(); await button('Exact').tap(); await button('Complete sale').tap();
  await seats(page); await expect(page.locator('.seats-view .status').first()).toContainText('already paid or cancelled on another screen');
  await expect(page.getByRole('button', { name: /Takeout - 1 items/ })).toHaveCount(0);
}));

test('kitchen: a tablet whose clock is hours ahead still prints every new ticket', { timeout: 60000 }, () => screen(async ({ context, page, open, order, fish }) => {
  await context.addInitScript(() => { const Real = Date, off = 6 * 3_600_000; window.Date = class extends Real { constructor(...a) { if (a.length) super(...a); else super(Real.now() + off); } static now() { return Real.now() + off; } }; });
  await open(); await order([{ menuItemId: fish.id, qty: 1 }], { tableId: 1, seatedAt: new Date().toISOString() });
  await expect.poll(() => page.evaluate(() => window.printed), { timeout: 10000 }).toContain('Table 1');
}, { role: 'kitchen', store: { [key('kitchenPrint')]: JSON.stringify({ on: true, method: 'usb', paper: '58', cut: false }) } }));

test('a slip the till printed because the kitchen screen was off comes out there later as a copy', { timeout: 90000 }, () => screen(async (s) => {
  const { app, browser, page, open, button } = s; await open(); await counterSale(s); await button('Complete sale').tap(); await button('No').tap();
  const printed = (p) => p.evaluate(() => window.printed); await expect.poll(() => printed(page)).toContain('KITCHEN'); assert(!(await printed(page)).includes('COPY'));
  await expect.poll(async () => (await app.request('/api/kitchen/tickets', await app.login('kitchen'))).data.tickets?.[0]?.till_slip ?? (await app.request('/api/kitchen/tickets?station=kitchen', await app.login('kitchen'))).data[0]?.till_slip).toBe(1);
  const other = await browser.newContext({ hasTouch: true, viewport: { width: 1280, height: 800 }, serviceWorkers: 'block' });
  await signInAt(other, app.base, 'kitchen'); await other.addInitScript(usbPrinter);
  await other.addInitScript(([k, v]) => localStorage.setItem(k, v), [key('kitchenPrint'), JSON.stringify({ on: true, method: 'usb', paper: '58', cut: false, since: '2026-01-01T00:00:00.000Z' })]);
  const kitchen = await other.newPage(); await kitchen.goto(`${app.base}/rairock/kitchen`); await kitchen.getByRole('button', { name: 'Tap to start kitchen display' }).tap();
  await expect.poll(() => printed(kitchen), { timeout: 15000 }).toContain('COPY, PRINTED AT TILL'); await other.close();
}, { store: { [key('printerMode')]: 'usb', [key('printLogo')]: 'false' } }));

test('⌫ stops when its key goes away, and takes the point along with the last decimal', { timeout: 60000 }, () => screen(async ({ context, app, page }) => {
  await signInAt(context, app.base, 'inventory'); await page.goto(`${app.base}/rairock/inventory`);
  const search = page.getByPlaceholder('Find an item').first(); await search.tap(); await expect(board(page)).toBeVisible();
  await search.fill('abcdefghijklmnopqrstuvwxyz'); await board(page).getByRole('button', { name: 'Delete', exact: true }).dispatchEvent('pointerdown');
  await expect(search).toHaveValue('abcdefghijklmnopqrstuvwxy'); await search.evaluate((el) => el.blur()); await expect(board(page)).toHaveCount(0);
  await page.waitForTimeout(700); const left = await search.inputValue(); await search.tap(); await page.waitForTimeout(700); await expect(search).toHaveValue(left); assert(left.length >= 24, left);
  await page.evaluate(() => { const box = document.createElement('input'); box.type = 'number'; box.step = '0.01'; box.setAttribute('aria-label', 'Test amount'); document.querySelector('.inventory-page').prepend(box); });
  const amount = page.getByLabel('Test amount'); await amount.tap(); await page.waitForTimeout(150); await press(page, ['1', '2', '.', '5']); await expect(amount).toHaveValue('12.5');
  await press(page, ['Delete']); await expect(amount).toHaveValue('12'); await press(page, ['Delete']); await expect(amount).toHaveValue('1');
}, { role: 'inventory' }));

test('with no answer from the server the till opens on the menu it last had', { timeout: 60000 }, () => screen(async ({ page, open }) => {
  await open(); await page.getByRole('button', { name: /Takeout.*no table/ }).tap(); await expect(page.locator('.menu-item').filter({ hasText: 'Review fish' }).first()).toBeVisible();
  await page.route('**/api/menu?*', () => {}); await page.reload(); await seats(page);
  await page.getByRole('button', { name: /Takeout.*no table/ }).tap(); await expect(page.locator('.menu-item').filter({ hasText: 'Review fish' }).first()).toBeVisible({ timeout: 3000 });
}));

// An unpaid order at Table 1, changed to two portions at the till and then cancelled there.
async function changeAndCancel({ page, open, button, order, fish }, afterEdit, afterCancel) {
  const made = await order([{ menuItemId: fish.id, qty: 1 }], { tableId: 1, seatedAt: new Date().toISOString() }), status = page.locator('.seats-view .status').first();
  const bill = () => page.getByRole('button', { name: /^Table 1, .*occupied/ }).tap();
  await open(); await bill(); await button(`Edit order #${made.receipt_label}`).tap();
  await page.locator('.cart-line').getByRole('button', { name: '+', exact: true }).tap(); await button('Save changes').tap();
  await expect(status).toContainText('now ₱200.00, not paid yet'); await afterEdit(status, made);
  await bill(); await button(`Cancel order #${made.receipt_label}`).tap();
  const dialog = page.getByRole('dialog', { name: `Cancel order #${made.receipt_label}` }); await dialog.getByRole('button', { name: 'Customer changed their mind' }).tap(); await dialog.getByRole('button', { name: 'Cancel order', exact: true }).tap();
  await expect(status).toContainText('nothing to give back'); await afterCancel(status, made);
}
const usbTill = { [key('printerMode')]: 'usb', [key('printLogo')]: 'false' };

test('with the kitchen screen off, a changed or cancelled order prints a slip for the kitchen', { timeout: 90000 }, () => screen(async (s) => {
  const { app, page, owner } = s, printed = () => page.evaluate(() => window.printed), slip = async (o) => (await app.request(`/api/orders/${o.id}`, owner)).data.till_slip;
  await changeAndCancel(s, async (status, made) => {
    await expect(status).toContainText('A kitchen slip marked ORDER CHANGED is printing'); await expect.poll(printed).toContain('*** ORDER CHANGED ***');
    await expect.poll(() => slip(made)).toBe(2);
  }, async (status, made) => {
    await expect(status).toContainText('A kitchen slip marked CANCELLED is printing'); await expect.poll(printed).toContain('*** CANCELLED ***');
    await expect.poll(() => slip(made)).toBe(0); assert(!(await printed()).includes('100.00'), 'no receipt came along');
  });
}, { store: usbTill }));

// A kitchen tablet beside the till, its display started, with a printer of its own or without one.
async function kitchenTablet({ app, browser }, printer) {
  const other = await browser.newContext({ hasTouch: true, viewport: { width: 1280, height: 800 }, serviceWorkers: 'block' });
  if (printer) {
    await other.addInitScript(usbPrinter);
    await other.addInitScript(([k, v]) => localStorage.setItem(k, v), [key('kitchenPrint'), JSON.stringify({ on: true, method: 'usb', paper: '58', cut: false, since: '2026-01-01T00:00:00.000Z' })]);
  }
  await signInAt(other, app.base, 'kitchen'); const kitchen = await other.newPage(); await kitchen.goto(`${app.base}/rairock/kitchen`); await kitchen.getByRole('button', { name: 'Tap to start kitchen display' }).tap();
  return { other, kitchen };
}

test('with the kitchen screen and its printer on, a changed or cancelled order prints nothing at the till', { timeout: 90000 }, () => screen(async (s) => {
  const { other, kitchen } = await kitchenTablet(s, true);
  await changeAndCancel(s, (status) => expect(status).toContainText('The kitchen sees the change.'), (status) => expect(status).toContainText('The kitchen is told.'));
  await expect.poll(() => kitchen.evaluate(() => window.printed)).toContain('*** CANCELLED ***');
  assert.equal(await s.page.evaluate(() => window.printed), ''); await other.close();
}, { store: usbTill }));

test('a kitchen tablet with no printer hands its tickets to the till', { timeout: 90000 }, () => screen(async (s) => {
  const { other, kitchen } = await kitchenTablet(s, false);
  await s.open();
  await s.order([{ menuItemId: s.fish.id, qty: 1 }], { tableId: 1, seatedAt: new Date().toISOString() });
  await expect.poll(() => s.page.evaluate(() => window.printed), { timeout: 20000 }).toContain('KITCHEN ORDER');
  await expect(kitchen.locator('.kp-banner')).toContainText('the till printed it'); await other.close();
}, { store: usbTill }));

test('a till that prints no kitchen slips says to tell the kitchen when its screen is off', { timeout: 90000 }, () => screen((s) => {
  const tell = (status) => expect(status).toContainText('The kitchen screen isn’t connected. Tell the kitchen.');
  return changeAndCancel(s, tell, tell);
}, { store: { ...usbTill, [key('kitchenSlip')]: 'never' } }));

test('a slip on the device’s own print screen says when an order changed', { timeout: 90000 }, () => screen((s) => {
  const slip = (text) => expect(s.page.locator('.r-slip')).toContainText(text, { timeout: 5000 });
  return changeAndCancel(s, () => slip('*** ORDER CHANGED ***'), () => slip('*** CANCELLED ***'));
}, { store: { [key('printerMode')]: 'browser' } }));

test('a paid receipt voided at the till says what to give back and prints the kitchen’s slip', { timeout: 90000 }, () => screen(async (s) => {
  const { page, open, button } = s; await open(); await counterSale(s); await button('Complete sale').tap(); await button('No').tap();
  await expect.poll(() => page.evaluate(() => window.printed)).toContain('KITCHEN'); await page.getByRole('button', { name: /^Receipts/ }).first().tap();
  await page.getByRole('button', { name: /Void/ }).first().tap(); await page.getByLabel('Reason').fill('Rang up twice'); await page.getByRole('dialog').getByRole('button', { name: /^Void/ }).tap();
  await expect(page.locator('.toast')).toContainText('Return ₱100.00. A kitchen slip marked CANCELLED is printing');
  await expect.poll(() => page.evaluate(() => window.printed)).toContain('*** CANCELLED ***');
}, { store: usbTill }));

test('an order prints its kitchen slip at the till when the kitchen’s laptop has just gone', { timeout: 90000 }, () => screen(async (s) => {
  const { page, open, button } = s; let available = true;
  await page.route('**/api/pos/printer', (route) => route.fulfill({ json: { available: false, online: false, name: null, stations: { kitchen: { available, name: 'Laptop kitchen printer', failed: 0, error: null } } } }));
  await open(); await counterSale(s); await page.waitForTimeout(300); available = false;
  await button('Complete sale').tap(); await button('No').tap();
  await expect.poll(() => page.evaluate(() => window.printed)).toContain('KITCHEN ORDER');
}, { store: usbTill }));

test('tapping Cancel order twice while the answer is slow prints one slip', { timeout: 90000 }, () => screen(async ({ page, open, button, order, fish }) => {
  const made = await order([{ menuItemId: fish.id, qty: 1 }]); let asked = 0;
  await page.route('**/api/orders/*/void', async (route) => { asked++; await new Promise((r) => setTimeout(r, 1000)); await route.continue(); });
  await open(); await button('Unpaid orders (1)').tap(); await button(`Cancel order #${made.receipt_label}`).tap(); await page.getByLabel('Reason').fill('Left');
  const dialog = page.getByRole('dialog'); await dialog.getByRole('button', { name: 'Cancel order', exact: true }).tap();
  await expect(dialog.getByRole('button', { name: 'Saving…' })).toBeDisabled(); await page.getByLabel('Reason').press('Enter');
  await expect(dialog.getByRole('button', { name: 'Keep order' })).toBeDisabled(); await page.keyboard.press('Escape'); await expect(dialog).toBeVisible();
  await expect(page.locator('.seats-view .status').first()).toContainText('marked CANCELLED is printing'); await page.waitForTimeout(800);
  assert.equal(asked, 1); assert.equal((await page.evaluate(() => window.printed)).split('*** CANCELLED ***').length, 2);
}, { store: usbTill }));

test('the staff-code pad has the screen to itself when the on-screen keyboard was open', { timeout: 60000 }, () => screen(async ({ app, page, open, button, order, fish, owner }) => {
  const made = await order([{ menuItemId: fish.id, qty: 1 }]); assert.equal((await app.request('/api/admin/staff', owner, { name: 'Ana', role: 'pos', code: '2468' })).status, 201);
  await open(); await button('Unpaid orders (1)').tap(); await button(`Cancel order #${made.receipt_label}`).tap(); await page.getByLabel('Reason').tap(); await expect(board(page)).toBeVisible(); await page.waitForTimeout(150);
  await press(page, ['a', 'Enter']); const pad = page.getByRole('dialog', { name: 'Staff code' }); await expect(pad).toBeVisible(); await expect(board(page)).toHaveCount(0);
  const cancel = await pad.getByRole('button', { name: 'Cancel' }).boundingBox(); assert(cancel.y + cancel.height <= 600, JSON.stringify(cancel));
}, { viewport: { width: 1024, height: 600 } }));

test('kitchen: an order called off while the screen was away prints CANCELLED, even when its ticket broke off half way', { timeout: 90000 }, () => screen(async ({ app, page, open, order, fish, pos }) => {
  await open(); await page.waitForTimeout(500); await page.evaluate(() => { window.unplugged = true; });
  const made = await order([{ menuItemId: fish.id, qty: 1 }], { tableId: 1, seatedAt: new Date().toISOString() }); await expect(page.locator('.kp-banner')).toContainText('1 ticket didn’t print');
  await page.goto(`${app.base}/healthz`); assert.equal((await app.request(`/api/orders/${made.id}/void`, pos, { reason: 'Left' })).status, 200);
  await open(); await expect.poll(() => page.evaluate(() => window.printed), { timeout: 15000 }).toContain('CANCELLED');
}, { role: 'kitchen', store: { [key('kitchenPrint')]: JSON.stringify({ on: true, method: 'usb', paper: '58', cut: false, since: '2026-01-01T00:00:00.000Z' }) } }));

test('the owner sees the money to give back and that the kitchen isn’t connected, together', { timeout: 60000 }, () => screen(async ({ app, page, context, order, fish }) => {
  await order([{ menuItemId: fish.id, qty: 1 }], null, { deferredPayment: false, cashTenderedCents: 10000, expectedTotalCents: 10000 });
  await context.request.post(`${app.base}/rairock/api/login`, { data: { role: 'admin', secret: 'test-password' } }); await page.goto(`${app.base}/rairock/admin#sales`);
  await page.locator('tr.receipt').first().click(); await page.getByRole('button', { name: 'Void receipt', exact: true }).click(); await page.getByLabel('Reason').fill('Left'); await page.getByRole('dialog').getByRole('button', { name: 'Void receipt' }).click();
  await expect(page.locator('.toast')).toContainText('₱100.00. The kitchen screen isn’t connected. Tell the kitchen.');
}, { role: null, viewport: { width: 1280, height: 800 } }));

for (const role of ['pos', 'waiter']) test(`${role}: after a change of mind about Change table, the next table starts empty and the order stays`, { timeout: 90000 }, () => screen(async ({ page, open, button }) => {
  const choose = async (n) => { await page.getByRole('button', { name: new RegExp(`^Table ${n}, `) }).tap(); await page.getByRole('dialog').getByRole('button', { name: /^Yes/ }).tap(); await expect(page.locator('.order-for')).toContainText(`Table ${n}`); };
  const step = (name) => page.locator('.flow-steps').getByRole('button', { name }).tap(), lines = page.locator('.cart-line');
  await open(); await choose(3); await page.getByLabel('Search the menu').fill('Review fish'); await page.locator('.menu-item').first().tap(); await expect(lines).toHaveCount(1);
  // Back to the order without picking a table.
  await button('Change table').tap(); await seats(page); await step(/Order/); await expect(page.locator('.order-for')).toContainText('Table 3');
  await step(/Table/); await seats(page); await choose(7); await expect(lines).toHaveCount(0);
  await button('Tables').tap(); await page.getByRole('button', { name: 'Table 3 - 1 items', exact: true }).tap(); await expect(page.locator('.order-for')).toContainText('Table 3'); await expect(lines).toHaveCount(1);
  // Picking a table still moves the order there.
  await button('Change table').tap(); await choose(5); await expect(lines).toHaveCount(1);
  await button('Tables').tap(); await expect(page.getByRole('button', { name: 'Table 5 - 1 items', exact: true })).toBeVisible(); await expect(page.getByRole('button', { name: 'Table 3 - 1 items', exact: true })).toHaveCount(0);
}, { role }));

test('the owner shows and hides a staff code under Staff & access', { timeout: 60000 }, () => screen(async ({ app, page, context, owner }) => {
  await app.request('/api/admin/staff', owner, { name: 'Ana', role: 'pos', code: '4829' });
  await context.request.post(`${app.base}/rairock/api/login`, { data: { role: 'admin', secret: 'test-password' } });
  await page.goto(`${app.base}/rairock/admin#staff`); const row = page.locator('.staff-roster tr').filter({ hasText: 'Ana' });
  await expect(row).toContainText('Set'); await expect(row).not.toContainText('4829');
  await row.getByRole('button', { name: /^Show Ana/ }).tap(); await expect(row).toContainText('4829');
  if (process.env.RAIROCK_SCREENSHOT_DIR) { await row.scrollIntoViewIfNeeded(); await page.screenshot({ path: `${process.env.RAIROCK_SCREENSHOT_DIR}/staff-code-shown.png` }); }
  await row.getByRole('button', { name: /^Hide Ana/ }).tap(); await expect(row).not.toContainText('4829');
}, { role: null }));

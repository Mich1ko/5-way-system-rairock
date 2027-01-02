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
async function fixture(run) {
  const app = await launch({ typedPrices: true }); let browser;
  try {
    browser = await chromium.launch({ headless: true, ...(executablePath ? { executablePath } : {}) });
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, serviceWorkers: 'block' });
    await context.request.post(`${app.base}/rairock/api/login`, { data: { role: 'admin', secret: 'test-password' } });
    const meal = await (await context.request.post(`${app.base}/rairock/api/menu/requests`, { data: { name: 'Quick meal', category: 'Seafood', priceCents: 19900, sendsToKitchen: true } })).json();
    const page = await context.newPage(), errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.goto(`${app.base}/rairock/pos`);
    await page.getByRole('heading', { name: 'Where are the customers sitting?' }).waitFor();
    await run({ app, context, page, meal });
    assert.deepEqual(errors, []);
  } finally { await browser?.close(); await app.close(); }
}
async function choose(page, n) {
  await page.getByRole('button', { name: new RegExp(`^Table ${n}, .*free$`) }).click();
  await page.getByRole('button', { name: `Yes, Table ${n}`, exact: true }).click();
}
async function addMeal(page) {
  await page.getByRole('searchbox', { name: 'Search the menu' }).fill('Quick meal');
  await page.getByRole('button', { name: /^Quick meal,/ }).click();
}
async function pay(page) {
  await page.getByRole('button',{name:'Next: Pay & print',exact:true}).click();
  await page.getByRole('button',{name:'Yes, lock it in',exact:true}).click();
}
const draftKey = '5way.rairock.drafts.cashier.v1';

test('drafts survive refresh, preserve discounts, switch safely and flag changed seating', { timeout: 90000 }, async () => fixture(async ({ app, context, page, meal }) => {
  await choose(page, 1); await addMeal(page);
  await page.getByRole('button', { name: 'Discount', exact: true }).click();
  await page.getByLabel('Amount / percent').fill('10');
  await page.locator('select[name=label]').selectOption('PWD');
  await page.getByLabel('Reason', { exact: true }).fill('Approved deduction');
  await page.getByRole('button', { name: 'Apply discount' }).click();
  await expect(page.getByText('Saved on this device', { exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByText('Resume unfinished order', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Table 1 - 1 items', exact: true }).click();
  await expect(page.locator('.pos-cart')).toContainText('Discount PWD');
  await page.getByRole('button', { name: 'Tables', exact: true }).click();
  await choose(page, 2); await addMeal(page); await addMeal(page);
  await page.getByRole('button', { name: 'Tables', exact: true }).click();
  await choose(page, 1);
  await expect(page.locator('.cart-line .qty span')).toHaveText('1');
  await page.getByRole('button', { name: 'Change table', exact: true }).click();
  await choose(page, 2);
  await expect(page.getByRole('dialog', { name: 'Table already has an unfinished order' })).toBeVisible();
  await page.getByRole('button', { name: 'Resume existing', exact: true }).click();
  await expect(page.locator('.cart-line .qty span')).toHaveText('2');
  const book = await page.evaluate(key => JSON.parse(localStorage.getItem(key)), draftKey);
  assert.equal(Object.keys(book.entries).length, 2);
  assert.equal((await (await context.request.get(`${app.base}/rairock/api/admin/day`)).json()).orders.length, 0);
  await context.request.post(`${app.base}/rairock/api/orders`, { data: { clientId: 'different-party', table: { tableId: 2, guests: 2, seatedAt: new Date().toISOString() }, items: [{ menuItemId: meal.id, qty: 1 }] } });
  await page.reload();
  await page.getByRole('button', { name: 'Table 2 - 2 items', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText("table's seating has changed");
  await page.getByRole('button', { name: 'Select destination table', exact: true }).click();
  await choose(page, 3);
  await expect(page.locator('.order-for')).toContainText('Table 3');
  page.once('dialog', d => d.accept());
  await page.getByRole('button', { name: 'Discard draft', exact: true }).click();
  await expect(page.locator('.cart-line')).toHaveCount(0);
  await page.evaluate(() => {
    const original = Storage.prototype.setItem;
    Storage.prototype.setItem = function(key, value) { if (key.includes('drafts.')) throw new DOMException('Full', 'QuotaExceededError'); return original.call(this, key, value); };
  });
  await addMeal(page);
  await expect(page.getByRole('alert')).toContainText('Draft not saved');
}));

test('interrupted checkout recovers its exact submission without duplicate sales', { timeout: 90000 }, async () => fixture(async ({ app, context, page }) => {
  await page.getByRole('button', { name: /Takeout.*no table/ }).click(); await addMeal(page);
  await pay(page); await page.getByRole('button', { name: 'Exact', exact: true }).click();
  await page.evaluate(() => {
    const original = Storage.prototype.setItem;
    Storage.prototype.setItem = function(key, value) { if (key.includes('pending.')) throw new DOMException('Full', 'QuotaExceededError'); return original.call(this, key, value); };
  });
  await page.route('**/api/orders', async route => { await route.fetch(); await route.abort('internetdisconnected'); });
  await page.getByRole('button', { name: 'Complete sale', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Checkout awaiting confirmation' })).toBeVisible();
  await page.unroute('**/api/orders');
  await page.reload();
  const report = async () => (await (await context.request.get(`${app.base}/rairock/api/admin/day`)).json());
  assert.equal((await report()).orders.length, 1);
  await page.getByRole('button', { name: 'Takeout - 1 items', exact: true }).click();
  await page.getByRole('button', { name: 'Check and finish checkout', exact: true }).click();
  await page.getByRole('button', { name: 'No', exact: true }).click();
  assert.equal((await report()).orders.length, 1);
  assert.deepEqual((await page.evaluate(key => JSON.parse(localStorage.getItem(key)), draftKey)).entries, {});
}));

test('touch keypads edit prices and cash, and table readiness updates automatically', { timeout: 90000 }, async () => fixture(async ({ app, context, page }) => {
  await page.getByRole('button',{name:/Takeout.*no table/}).click();
  await page.getByRole('searchbox', { name: 'Search the menu' }).fill('Grilled Pompano');
  await page.getByRole('button', { name: /^Grilled Pompano,/ }).click();
  await page.getByLabel('Weight', { exact: true }).fill('650');
  await page.getByRole('radio', { name: 'g', exact: true }).check();
  await page.getByLabel('Final portion price').click();
  const keys = page.getByRole('group', { name: 'Portion price keypad' });
  for (const key of ['1', '2', '3', '.', '4', '5', '6']) await keys.getByRole('button', { name: key, exact: true }).click();
  await expect(page.getByLabel('Final portion price')).toHaveValue('123.45');
  await keys.getByRole('button', { name: 'Backspace', exact: true }).click();
  await expect(page.getByLabel('Final portion price')).toHaveValue('123.4');
  await keys.getByRole('button', { name: 'Clear', exact: true }).click();
  for (const key of ['2', '5', '0']) await keys.getByRole('button', { name: key, exact: true }).click();
  await page.getByRole('button', { name: 'Add portion', exact: true }).click();
  await pay(page);
  const cashKeys = page.getByRole('group', { name: 'Cash keypad' });
  for (const key of ['5', '0', '0']) await cashKeys.getByRole('button', { name: key, exact: true }).click();
  await expect(page.getByLabel('Cash received', { exact: true })).toHaveValue('500');
  await expect(page.getByLabel('Cash received', { exact: true })).toHaveAttribute('inputmode', 'none');
  await expect(page.locator('.change-row')).toContainText('250.00');
  // Entry happens on contact, without waiting for release or counting the click twice.
  await cashKeys.getByRole('button', { name: 'Clear', exact: true }).click();
  const five = cashKeys.getByRole('button', { name: '5', exact: true });
  await five.hover();
  await page.mouse.down();
  await expect(page.getByLabel('Cash received', { exact: true })).toHaveValue('5');
  await page.mouse.up();
  await expect(page.getByLabel('Cash received', { exact: true })).toHaveValue('5');
  // A burst in the same frame retains repeated digits and decimal validation.
  await cashKeys.evaluate(group => {
    const sequence = ['Clear', '1', '1', '2', '.', '3', '4', '5', '.', 'Backspace', '4'];
    for (const key of sequence) {
      const button = [...group.querySelectorAll('button')].find(el => el.getAttribute('aria-label') === key);
      button.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, pointerType: 'touch', isPrimary: true, button: 0 }));
      button.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
    }
  });
  await expect(page.getByLabel('Cash received', { exact: true })).toHaveValue('112.34');
  await cashKeys.getByRole('button', { name: 'Clear', exact: true }).press('Enter');
  await five.press('Enter');
  await cashKeys.getByRole('button', { name: '0', exact: true }).press('Space');
  await cashKeys.getByRole('button', { name: '0', exact: true }).press('Enter');
  await expect(page.getByLabel('Cash received', { exact: true })).toHaveValue('500');
  await page.setViewportSize({ width: 800, height: 1280 });
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
  await page.setViewportSize({ width: 1280, height: 800 });
  await expect(page.getByRole('button', { name: 'Complete sale', exact: true })).toBeInViewport();
  await page.getByRole('button', { name: 'Complete sale', exact: true }).click();
  await page.getByRole('button', { name: 'No', exact: true }).click();
  const paidSale = (await (await context.request.get(`${app.base}/rairock/api/admin/day`)).json()).orders[0];
  const tableOrder=await context.request.post(app.base+'/rairock/api/orders',{data:{clientId:'keypad-table-progress',deferredPayment:true,table:{tableId:1,guests:2,seatedAt:new Date().toISOString()},items:[{menuItemId:paidSale.items[0].menu_item_id,qty:1,manualPrice:true,unitPriceCents:25000,weightValue:650,weightUnit:'g'}]}});
  assert(tableOrder.ok(),await tableOrder.text());const sale=await tableOrder.json();
  await expect(page.locator('.fm-status').first()).toHaveText('Waiting');
  await context.request.patch(`${app.base}/rairock/api/orders/${sale.id}/kitchen`, { data: { status: 'preparing' } });
  await expect(page.locator('.fm-status').first()).toHaveText('Preparing');
  await context.request.patch(`${app.base}/rairock/api/orders/${sale.id}/kitchen`, { data: { status: 'ready' } });
  await expect(page.locator('.fm-status').first()).toHaveText('Ready');
  await expect(page.getByRole('button', { name: /^Table 1, .*occupied/ })).toBeVisible();
  await context.setOffline(true);
  const owner = await app.login('admin');
  const extra = await app.request('/api/orders', owner, { clientId: 'reconnect-extra', table: { tableId: 1, guests: 2, seatedAt: sale.seated_at }, items: [{ menuItemId: sale.items[0].menu_item_id, qty: 1, manualPrice: true, unitPriceCents: 10000, weightValue: 650, weightUnit: 'g' }] });
  assert.equal(extra.status, 201);
  await context.setOffline(false);
  await expect(page.locator('.fm-status').first()).toHaveText('Partly ready', { timeout: 15000 });
}));

test('Cashier completed drafts keep portion metadata through sign-out and finish safely once the connection returns', { timeout: 90000 }, async () => fixture(async ({ app, context, page }) => {
  await page.goto(`${app.base}/rairock/pos`);
  await page.getByRole('button',{name:/Takeout.*no table/}).click();
  await page.getByRole('searchbox', { name: 'Search the menu' }).fill('Grilled Pompano');
  await page.getByRole('button', { name: /^Grilled Pompano,/ }).click();
  await page.getByLabel('Weight', { exact: true }).fill('650');
  await page.getByRole('radio', { name: 'g', exact: true }).check();
  await page.getByLabel('Final portion price').fill('450.50');
  await page.getByRole('button', { name: 'Add portion', exact: true }).click();
  await pay(page);
  await page.getByLabel('Cash received', { exact: true }).fill('500');
  await expect(page.locator('.draft-saved')).toBeVisible();
  await context.request.post(`${app.base}/rairock/api/logout`);
  await page.reload();
  await page.getByLabel('PIN', { exact: true }).waitFor();
  await context.request.post(`${app.base}/rairock/api/login`, { data: { role: 'admin', secret: 'test-password' } });
  await page.goto(`${app.base}/rairock/pos`);
  await page.getByRole('button', { name: 'Takeout - 1 items', exact: true }).click();
  await pay(page);
  await expect(page.locator('.summary-lines')).toContainText('650 g');
  await expect(page.getByLabel('Cash received', { exact: true })).toHaveValue('500');
  await page.route('**/api/orders', route => route.abort('internetdisconnected'));
  await page.getByRole('button', { name: 'Complete sale', exact: true }).click();
  // Without a connection the sale is kept whole on this device until the server confirms it.
  await expect(page.getByRole('dialog', { name: 'Checkout awaiting confirmation' })).toBeVisible();
  await page.unroute('**/api/orders');
  await page.getByRole('button', { name: 'Check and finish checkout', exact: true }).click();
  await page.getByRole('button',{name:'No',exact:true}).click();
  assert.deepEqual((await page.evaluate(key => JSON.parse(localStorage.getItem(key)), draftKey)).entries, {});
  await expect.poll(async () => (await (await context.request.get(`${app.base}/rairock/api/admin/day`)).json()).orders.length).toBe(1);
  const order = (await (await context.request.get(`${app.base}/rairock/api/admin/day`)).json()).orders[0];
  assert.equal(order.items[0].weight_value, 650); assert.equal(order.items[0].weight_unit, 'g');
  assert.equal(order.items[0].unit_price_cents, 45050);
  await page.getByRole('button', { name: 'Receipts', exact: true }).click();
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await page.reload();
  await expect(page.getByText('Resume unfinished order', { exact: true })).toHaveCount(0);
}));

test('daily best seller dates and rankings are separate from live KPI cards', { timeout: 90000 }, async () => fixture(async ({ app, context, page, meal }) => {
  const costly = await (await context.request.post(`${app.base}/rairock/api/menu/requests`, { data: { name: 'Premium meal', category: 'Seafood', priceCents: 99900 } })).json();
  for (const [item, qty, clientId] of [[meal, 3, 'popular'], [costly, 1, 'premium']]) await context.request.post(`${app.base}/rairock/api/orders`, { data: { clientId, items: [{ menuItemId: item.id, qty }] } });
  await page.goto(`${app.base}/rairock/admin`);
  const card = page.getByRole('region', { name: 'Daily best sellers', exact: true });
  await expect(card.locator('.business-row').first()).toContainText('Quick meal');
  await card.getByRole('button', { name: 'Sales value', exact: true }).click();
  await expect(card.locator('.business-row').first()).toContainText('Premium meal');
  const today = await card.getByLabel('Best sellers date').inputValue();
  await card.getByRole('button', { name: 'Previous day', exact: true }).click();
  await expect(card).toContainText('No items sold on');
  await expect(page.locator('.overview-caption')).toContainText('Trading today');
  assert.equal(await page.locator('.business-cards').innerText().then(t => t.includes('Paid receipts')), true);
  await card.getByRole('button', { name: 'Today', exact: true }).click();
  await expect(card.getByLabel('Best sellers date')).toHaveValue(today);
  await card.getByRole('button', { name: 'Next day', exact: true }).isDisabled().then(v => assert.equal(v, true));
  await card.getByRole('link', { name: 'View all', exact: true }).click();
  await expect(page.locator('.admin')).toContainText('Items sold');
  await expect(page.locator('.admin .admin-columns').first().locator('tbody tr').first()).toContainText('Premium meal');
}));

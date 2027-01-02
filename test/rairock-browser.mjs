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

async function paymentStep(page) {
  await page.getByRole('button',{name:'Next: Pay & print',exact:true}).click();
  await page.getByRole('button',{name:'Yes, lock it in',exact:true}).click();
}

test('cashier applies and edits discounts, prints deductions, and recovers an unconfirmed discount order', { timeout: 90000 }, async () => {
  const app = await launch();
  let browser;
  try {
    browser = await chromium.launch({ headless: true, ...(executablePath ? { executablePath } : {}) });
    const context = await browser.newContext({ viewport: { width: 1024, height: 768 }, serviceWorkers: 'block' });
    await context.request.post(`${app.base}/rairock/api/login`, { data: { role: 'admin', secret: 'test-password' } });
    await context.request.post(`${app.base}/rairock/api/menu/requests`, {
      data: { name: 'Discount browser meal', category: 'Seafood', priceCents: 100000 },
    });
    const page = await context.newPage(), errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(`${app.base}/rairock/pos`);
    const addMeal = async () => {
      await page.getByRole('searchbox', { name: 'Search the menu' }).fill('Discount browser meal');
      await page.getByRole('button', { name: /^Discount browser meal,/ }).click();
    };
    const applyDiscount = async (kind, amount, label) => {
      await page.getByRole('button', { name: 'Discount', exact: true }).click();
      await page.locator('.dining-form select[name="kind"]').selectOption(kind);
      await page.getByLabel('Amount / percent').fill(amount);
      await page.locator('.dining-form select[name="label"]').selectOption(label);
      await page.getByLabel('Reason', { exact: true }).fill('Approved manual discount');
      await page.getByRole('button', { name: 'Apply discount', exact: true }).click();
    };
    await page.getByRole('button', { name: /Takeout.*no table/ }).click();
    await addMeal();
    await applyDiscount('percent', '10', 'PWD');
    await expect(page.locator('.pos-cart .totals')).toContainText('−₱100.00');
    await expect(page.locator('.pos-cart .totals .grand').last()).toHaveText('₱900.00');
    await page.getByRole('button', { name: 'Undo discount', exact: true }).click();
    await expect(page.locator('.pos-cart .totals .grand').last()).toHaveText('₱1,000.00');
    await applyDiscount('percent', '10', 'PWD');
    await paymentStep(page);
    await expect(page.locator('.pay-summary')).toContainText('Discount PWD');
    await expect(page.locator('.pay-summary')).toContainText('−₱100.00');
    await page.getByPlaceholder('0.00', { exact: true }).fill('1000');
    await expect(page.locator('.change-row')).toContainText('₱100.00');
    await page.getByRole('button', { name: 'Complete sale', exact: true }).click();
    await page.getByRole('button', { name: 'No', exact: true }).click();
    await expect(page.locator('.print-receipt')).toContainText('Discount PWD');
    await expect(page.locator('.print-receipt')).toContainText('−₱100.00');
    await page.getByRole('button', { name: 'Receipts', exact: true }).click();
    await page.getByRole('button', { name: 'Edit', exact: true }).click();
    await applyDiscount('fixed', '125', 'Senior');
    await page.getByRole('button', { name: 'Save changes', exact: true }).click();
    await expect(page.locator('.pos-cart .status').first()).toContainText('Give back ₱25.00');
    await expect(page.locator('.print-receipt')).toContainText('Discount Senior');
    await expect(page.locator('.print-receipt')).toContainText('−₱125.00');
    await addMeal();
    await applyDiscount('fixed', '50', '');
    await page.getByRole('button', { name: 'Discount', exact: true }).click();
    await page.getByRole('button', { name: 'Remove discount', exact: true }).click();
    await expect(page.locator('.pos-cart .totals .grand').last()).toHaveText('₱1,000.00');
    await applyDiscount('fixed', '50', '');
    await page.route(/\/api\/(?:orders|pos\/pay-completed)$/, route => route.abort('internetdisconnected'));
    await paymentStep(page);
    await page.getByRole('button', { name: 'Exact', exact: true }).click();
    await page.getByRole('button', { name: 'Complete sale', exact: true }).click();
    await expect(page.getByRole('dialog',{name:'Checkout awaiting confirmation'})).toBeVisible();
    await page.unroute(/\/api\/(?:orders|pos\/pay-completed)$/);
    await page.getByRole('button',{name:'Check and finish checkout',exact:true}).click();
    await page.getByRole('button',{name:'No',exact:true}).click();
    await expect.poll(async () => (await (await context.request.get(`${app.base}/rairock/api/pos/today`)).json()).orders.length).toBe(2);
    const report = await (await context.request.get(`${app.base}/rairock/api/admin/day`)).json();
    assert.deepEqual(report.orders.map(o => o.discount_cents).sort((a, b) => a - b), [5000, 12500]);
    assert.equal(report.summary.gross_cents, 182500);
    assert.deepEqual(errors, []);
  } finally { await browser?.close(); await app.close(); }
});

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
    for (const [role, selector] of [['pos', '.pos-main'], ['waiter', '.pos-main'],
      ['inventory', '.stock'], ['kitchen', '.kitchen-page'], ['admin', '.admin']]) {
      await page.goto(`${app.base}/${role}`);
      await page.locator(selector).waitFor();
      assert.match(await page.title(), /RaiRock Seafoods/);
      assert.equal(await page.locator('html').getAttribute('data-store'), 'rairock');
      if(role==='pos')await page.getByRole('button',{name:'Takeout · no table',exact:true}).click();
      if (role === 'pos') {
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

test('staff enter weights and prices, edit individual portions, and recover an unconfirmed receipt', { timeout: 90000 }, async () => {
  const app = await launch({ typedPrices: true });
  let browser;
  try {
    browser = await chromium.launch({ headless: true, ...(executablePath ? { executablePath } : {}) });
    const context = await browser.newContext({ viewport: { width: 1024, height: 768 }, serviceWorkers: 'block' });
    const page = await context.newPage(), errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(`${app.base}/pos`);
    await page.getByLabel('PIN', { exact: true }).fill('5678');
    await page.getByRole('button', { name: 'Open', exact: true }).click();
    await page.locator('.pos-main').waitFor();
    await page.getByRole('button',{name:'Takeout · no table',exact:true}).click();
    await page.getByRole('searchbox', { name: 'Search the menu' }).fill('Sashimi');
    await page.getByRole('button', { name: /^Sashimi \(Tuna\),/ }).click();
    await expect(page.locator('.portion-form')).toHaveCount(0);
    await expect(page.locator('.cart-line')).toHaveCount(1);
    await expect(page.locator('.cart-line')).toContainText('448.00');
    await expect(page.getByRole('button', {name:'Weight / price',exact:true})).toHaveCount(0);
    for(const [name,price] of [['Sizzling Pusit','459.00'],['Spaghetti','212.00'],['Leeg Ng Manok Kebab','199.00'],['Spicy Chicken Lamang Loob','199.00'],['Hot Chicken Wings','199.00'],['Hot Manchow Soup with Chicken Feet','199.00'],['Grilled Isol Kebab','199.00']]) {
      await page.getByRole('searchbox',{name:'Search the menu'}).fill(name);
      await page.getByRole('button',{name:new RegExp('^'+name+',')}).click();
      await expect(page.locator('.portion-form')).toHaveCount(0);
      await expect(page.locator('.cart-line').last()).toContainText(price);
    }
    await page.getByRole('button', { name: 'Clear', exact: true }).click();
    await page.getByRole('searchbox', { name: 'Search the menu' }).fill('Grilled Pompano');
    await page.getByRole('button', { name: /^Grilled Pompano, By weight/ }).click();
    await page.getByLabel('Final portion price (₱)').fill('420');
    await page.getByRole('button', { name: 'Add portion', exact: true }).click();
    await expect(page.locator('.portion-form').getByRole('alert')).toHaveText('Enter the weight from the scale');
    await page.getByLabel('Weight', { exact: true }).fill('6');
    await page.getByRole('radio', { name: 'kg', exact: true }).check();
    await expect(page.locator('.portion-echo')).toHaveText('6,000 g of Grilled Pompano · ₱420');
    await page.getByRole('button', { name: 'Add portion', exact: true }).click();
    await expect(page.locator('.portion-form').getByRole('alert')).toContainText('6,000 g is unusual for one order');
    await page.getByLabel('Weight', { exact: true }).fill('600');
    await page.getByRole('radio', { name: 'g', exact: true }).check();
    await page.getByRole('button', { name: 'Add portion', exact: true }).click();
    await expect(page.locator('.cart-line')).toContainText('420.00');
    await page.getByRole('button', { name: 'Clear', exact: true }).click();
    const add = async (weight, unit, price) => {
      await page.getByRole('button', { name: /^Grilled Pompano, By weight/ }).click();
      await page.getByLabel('Weight', { exact: true }).fill(weight);
      await page.getByRole('radio', { name: unit, exact: true }).check();
      await page.getByLabel('Final portion price (₱)').fill(price);
      if (process.env.RAIROCK_SCREENSHOT_DIR) {
        fs.mkdirSync(process.env.RAIROCK_SCREENSHOT_DIR, { recursive: true });
        await page.screenshot({ path: path.join(process.env.RAIROCK_SCREENSHOT_DIR, 'portion-entry.png'), fullPage: true });
      }
      await page.getByRole('button', { name: 'Add portion', exact: true }).click();
    };
    await add('650', 'g', '450');
    await add('1.2', 'kg', '780');
    await expect(page.locator('.cart-line')).toHaveCount(2);
    await expect(page.locator('.cart-lines')).toContainText('650 g');
    await expect(page.locator('.cart-lines')).toContainText('1.2 kg');
    // Edit just the first portion, leaving the second untouched.
    await page.locator('.cart-line').first().getByRole('button', { name: 'Weight / price' }).click();
    await page.getByLabel('Weight', { exact: true }).fill('700');
    await page.getByLabel('Final portion price (₱)').fill('500');
    await page.getByRole('button', { name: 'Save portion' }).click();
    await expect(page.locator('.cart-lines')).toContainText('700 g');
    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    await expect(page.locator('.cart-lines')).toContainText('650 g');
    await paymentStep(page);
    await page.getByRole('button', { name: 'Exact', exact: true }).click();
    await page.getByRole('button', { name: 'Complete sale', exact: true }).click();
    await page.getByRole('button',{name:'No',exact:true}).click();
    await expect(page.locator('.print-receipt')).toContainText('650 g');
    await expect(page.locator('.print-receipt')).toContainText('1.2 kg');
    await page.getByRole('button', { name: 'Receipts', exact: true }).click();
    await expect(page.locator('.receipt-card')).toContainText('1.2 kg');
    await page.getByRole('button', { name: 'Edit', exact: true }).click();
    await expect(page.locator('.cart-line')).toHaveCount(2);
    await page.locator('.cart-line').first().getByRole('button', { name: 'Weight / price' }).click();
    await page.getByLabel('Final portion price (₱)').fill('460');
    await page.getByRole('button', { name: 'Save portion' }).click();
    await page.getByRole('button', { name: 'Save changes', exact: true }).click();
    await expect(page.locator('.pos-cart .status').first()).toContainText('Collect');
    await expect(page.locator('.print-receipt')).toContainText('1,240.00');
    await add('900', 'g', '625.50');
    await page.route(/\/api\/(?:orders|pos\/pay-completed)$/, route => route.abort('internetdisconnected'));
    await paymentStep(page);
    await page.getByRole('button', { name: 'Exact', exact: true }).click();
    await page.getByRole('button', { name: 'Complete sale', exact: true }).click();
    await expect(page.getByRole('dialog',{name:'Checkout awaiting confirmation'})).toBeVisible();
    await page.unroute(/\/api\/(?:orders|pos\/pay-completed)$/);
    await page.getByRole('button',{name:'Check and finish checkout',exact:true}).click();
    await page.getByRole('button',{name:'No',exact:true}).click();
    await expect.poll(async () => {
      const response = await context.request.get(`${app.base}/rairock/api/pos/today`);
      if (!response.ok()) return 0;
      return (await response.json()).orders.length;
    }).toBe(2);
    const saved = await context.request.get(`${app.base}/rairock/api/pos/today`);
    const offlineOrder = (await saved.json()).orders.find(o => o.items.some(i => i.weight_value === 900));
    assert.equal(offlineOrder.items[0].unit_price_cents, 62550);
    const kitchen = await context.newPage();
    await context.request.post(`${app.base}/rairock/api/login`, { data: { role: 'admin', secret: 'test-password' } });
    await kitchen.goto(`${app.base}/rairock/kitchen`);
    await expect(kitchen.locator('.tickets')).toContainText('900 g');
    await expect(kitchen.locator('.tickets')).toContainText('1.2 kg');
    assert.deepEqual(errors, []);
  } finally { await browser?.close(); await app.close(); }
});

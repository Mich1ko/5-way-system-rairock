import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { rairockMenu, seedRairockMenu } from '../rairock-menu.js';
import { launch } from './support/server.mjs';

test('by-weight dishes carry the rate per 100 g and Creamy Dory is sold each', () => {
  const pesos = name => rairockMenu.find(m => m.name === name).priceCents / 100;
  assert.deepEqual(['Grilled Pusit', 'Deep Fried Shrimps', 'Crispy Buntot', 'Grilled Panga', 'Grilled Tuna Belly', 'Adobong Bagaybay',
    'Adobong Bihod (with Sauce)', 'Grilled Kitong', 'Grilled Pompano', 'Barilis', 'Tinola Lapu (Unod)', 'Tinola Lapu (Ulo)'].map(pesos),
  [220, 220, 68, 118, 157, 110, 110, 160, 160, 240, 280, 180]);
  for (const dory of rairockMenu.filter(m => /^(Pinaputok na Creamy|Creamy Dory (Steak|Fillet)|Steamed Creamy)/.test(m.name)))
    assert.deepEqual([dory.priceCents, dory.pricingMode, dory.category], [39800, 'fixed', 'Creamy Dory']);
});

test('an existing menu takes the rates once, keeping a price already set', () => {
  const db = new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE menu_items (id INTEGER PRIMARY KEY, name TEXT, category TEXT, price_cents INTEGER, pricing_mode TEXT, sends_to_kitchen INTEGER);`);
  const add = db.prepare("INSERT INTO menu_items(name,category,price_cents,pricing_mode,sends_to_kitchen) VALUES(?,?,?,'weight',1)");
  add.run('Grilled Pusit', 'Pusit / Squid (By Weight)', 0); add.run('Grilled Kitong', 'Kitong (By Weight)', 9900);
  add.run('Tinola Lapu', 'Lapu (By Weight)', 0); add.run('Creamy Dory Steak', 'Creamy Dory (By Weight)', 0);
  seedRairockMenu(db); seedRairockMenu(db);
  const row = name => db.prepare('SELECT * FROM menu_items WHERE name = ?').all(name);
  assert.equal(row('Grilled Pusit')[0].price_cents, 22000);
  assert.equal(row('Grilled Kitong')[0].price_cents, 9900);
  assert.equal(row('Tinola Lapu').length, 0);
  assert.deepEqual([row('Tinola Lapu (Unod)')[0].id, row('Tinola Lapu (Unod)')[0].price_cents], [3, 28000]);
  assert.equal(row('Creamy Dory Steak').length, 1);
  assert.deepEqual([row('Creamy Dory Steak')[0].price_cents, row('Creamy Dory Steak')[0].pricing_mode], [39800, 'fixed']);
});

test('the till works out the price from the weight, whatever price the tablet sends', async () => {
  const app = await launch();
  try {
    const owner = await app.login('admin'), pos = await app.login('pos');
    const menu = (await app.request('/api/admin/menu', owner)).data, find = name => menu.find(m => m.name === name);
    const sale = await app.request('/api/orders', pos, { clientId: 'rate-1', deferredPayment: true, items: [
      { menuItemId: find('Grilled Panga').id, qty: 1, weightValue: 350, weightUnit: 'g', unitPriceCents: 1 },
      { menuItemId: find('Grilled Pusit').id, qty: 1, weightValue: 1.2, weightUnit: 'kg' },
      { menuItemId: find('Creamy Dory Fillet').id, qty: 2 }] });
    assert.equal(sale.status, 201, JSON.stringify(sale.data));
    assert.deepEqual(sale.data.items.map(i => i.unit_price_cents), [41300, 264000, 39800]);
    const unweighed = await app.request('/api/orders', pos, { clientId: 'rate-2', deferredPayment: true, items: [{ menuItemId: find('Grilled Panga').id, qty: 1 }] });
    assert.equal(unweighed.status, 400);
  } finally { await app.close(); }
});

test('the cashier is asked for today’s prices once a day and can change them again', async () => {
  const app = await launch({ askRates: true });
  try {
    const pos = await app.login('pos'), waiter = await app.login('waiter');
    const read = async () => (await app.request('/api/pos/day-rates', pos)).data;
    const first = await read();
    assert.equal(first.confirmed, false);
    assert.deepEqual(first.rows.filter(r => r.name.startsWith('Lapu')).map(r => [r.name, r.cents]), [['Lapu (Unod)', 28000], ['Lapu (Ulo)', 18000]]);
    assert.equal((await app.request('/api/pos/day-rates', waiter, { rates: [] })).status, 403);
    assert.equal((await app.request('/api/pos/day-rates', pos, { rates: [{ name: 'Kitong', cents: 0 }] })).status, 400);
    const saved = await app.request('/api/pos/day-rates', pos, { rates: [{ name: 'Lapu (Ulo)', cents: 19000 }] });
    assert.equal(saved.status, 200); assert.equal(saved.data.confirmed, true);
    const menu = (await app.request('/api/menu', pos)).data.items;
    const price = name => menu.find(m => m.name === name).price_cents;
    assert.deepEqual([price('Tinola Lapu (Ulo)'), price('Sinigang Lapu (Ulo)'), price('Tinola Lapu (Unod)')], [19000, 19000, 28000]);
    assert.equal((await app.request('/api/pos/day-rates', pos, { rates: [{ name: 'Lapu (Ulo)', cents: 20000 }] })).status, 200);
    assert.equal((await read()).rows.find(r => r.name === 'Lapu (Ulo)').cents, 20000);
  } finally { await app.close(); }
});

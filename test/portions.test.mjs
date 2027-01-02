import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { rairockMenu, seedRairockMenu } from '../rairock-menu.js';
import { launch } from './support/server.mjs';

test('photo menu coverage, serving variants, and repeat-safe additive import', () => {
  const counts = Object.fromEntries([...new Set(rairockMenu.map(i => i.category))].map(category =>
    [category, rairockMenu.filter(i => i.category === category).length]));
  assert.deepEqual(counts, {
    Seafood: 23, Kambing: 5, Chicken: 17, Beef: 10, 'Breakfast (8–10 AM)': 3,
    'Salads / Vegetarian': 12, 'Snacks / Kids Menu': 12, Dessert: 4,
    'Rai Rock Sizzling Specials': 7, 'Pasta, Noodles & Rice': 16,
    Beers: 8, 'Liquor / Wine': 18, Appetizers: 3, Pulutan: 5,
    'Pusit / Squid (By Weight)': 3, 'Tuna Buntot (By Weight)': 4,
    'Tuna Panga (By Weight)': 3, 'Tuna Belly (By Weight)': 5,
    'Bagaybay (By Weight)': 1, 'Kitong (By Weight)': 4,
    'Shrimps (By Weight)': 6, 'Lapu (By Weight)': 8, 'Barilis (By Weight)': 1, 'Bihod (By Weight)': 3,
    'Pompano (By Weight)': 5, 'Creamy Dory': 4,
  });
  assert.equal(new Set(rairockMenu.map(i => i.name)).size, 190);
  for (const [name, price] of [['Sizzling Mixed Seafood', 41300], ['Rai Rock Fried Chicken (Full)', 79800],
    ['Mojitos Gold Teq (3 Shots)', 6800], ['Tequila J.C Special (1 Shot)', 15800],
    ['Fundador (1 Glass)', 8800], ['Chivas Regal (1 Glass)', 24500], ['Absolut (1 Shot)', 12800],
    ['Black Label (1 Glass)', 26800], ['San Mig Lemon', 8000], ['San Mig Apple', 8000],
    ['Buttered Chicken', 42900], ['Fried Shrimp', 37800], ['Coleslaw', 28800], ['Raw Broccoli Salad', 28800], ['Sliced Bread (Loaf)', 14000], ['Sliced Bread (1 Order)', 7000]]) {
    assert.equal(rairockMenu.find(i => i.name === name)?.priceCents, price, name);
  }
  const db = new DatabaseSync(':memory:');
  try {
    db.exec(`CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT);
      CREATE TABLE menu_items (id INTEGER PRIMARY KEY, name TEXT, category TEXT, price_cents INTEGER, pricing_mode TEXT, sends_to_kitchen INTEGER);
      INSERT INTO menu_items VALUES (900, 'Staff Special', 'Specials', 12300, 'fixed', 1);`);
    seedRairockMenu(db);
    db.exec("UPDATE menu_items SET price_cents = 99900 WHERE name = 'Bulalo'");
    seedRairockMenu(db);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM menu_items').get().n, 191);
    assert.equal(db.prepare("SELECT price_cents FROM menu_items WHERE name = 'Bulalo'").get().price_cents, 99900);
    assert.equal(db.prepare('SELECT name FROM menu_items WHERE id = 900').get().name, 'Staff Special');
  } finally { db.close(); }
});

test('weighed sales validate, keep independent portions, replay safely, edit and reach the kitchen', async () => {
  const app = await launch({ typedPrices: true });
  try {
    const pos = await app.login('pos'), kitchen = await app.login('kitchen'), owner = await app.login('admin');
    const menu = (await app.request('/api/menu', pos)).data.items;
    const fish = menu.find(i => i.name === 'Grilled Pompano'), rice = menu.find(i => i.name === '1 Cup Rice');
    assert.equal(fish.pricing_mode, 'weight');
    const portion = { menuItemId: fish.id, qty: 1, unitPriceCents: 45000, weightValue: 650, weightUnit: 'g' };
    let serial = 0;
    const sale = items => app.request('/api/orders', pos, { clientId: `portion-${++serial}`, items });
    for (const bad of [
      { unitPriceCents: undefined }, { unitPriceCents: -1 }, { unitPriceCents: 1.5 },
      { unitPriceCents: 1_000_001 }, { weightValue: undefined }, { weightValue: 0 },
      { weightValue: -2 }, { weightValue: '650' }, { weightUnit: 'lb' },
      { weightValue: 101, weightUnit: 'kg' }, { weightValue: 0.0001 }, { qty: 100 },
    ]) {
      assert.equal((await sale([{ ...portion, ...bad }])).status, 400, JSON.stringify(bad));
    }
    const body = { clientId: 'offline-weighed', createdAt: new Date().toISOString(), cashTenderedCents: 150000,
      items: [portion, { ...portion, unitPriceCents: 78000, weightValue: 1.2, weightUnit: 'kg' },
        { menuItemId: rice.id, qty: 2, unitPriceCents: 1 }] };
    const saved = await app.request('/api/orders', pos, body);
    assert.equal(saved.status, 201);
    assert.equal(saved.data.total_cents, 137000);
    assert.equal(saved.data.change_cents, 13000);
    assert.deepEqual(saved.data.items.map(i => [i.weight_value, i.weight_unit, i.unit_price_cents]),
      [[650, 'g', 45000], [1.2, 'kg', 78000], [null, null, 7000]]);
    const replay = await app.request('/api/orders', pos, body);
    assert.equal(replay.data.id, saved.data.id);
    assert.equal((await app.request('/api/kitchen/tickets', kitchen)).data[0].items[1].weight_value, 1.2);
    await app.request(`/api/orders/${saved.data.id}/kitchen`, kitchen, { status: 'ready' }, 'PATCH');
    const editLines = saved.data.items.map(i => ({ id: i.id, menuItemId: i.menu_item_id, qty: i.qty }));
    const edited = await app.request(`/api/orders/${saved.data.id}`, pos, {
      items: [{ ...editLines[0], unitPriceCents: 50000, weightValue: 700, weightUnit: 'g' }, ...editLines.slice(1)],
    }, 'PATCH');
    assert.equal(edited.status, 200);
    assert.equal(edited.data.differenceCents, 5000);
    assert.equal(edited.data.order.kitchen_status, 'new');
    assert.deepEqual(edited.data.order.items.map(i => [i.weight_value, i.unit_price_cents]),
      [[700, 50000], [1.2, 78000], [null, 7000]]);
    const removed = await app.request(`/api/orders/${saved.data.id}`, pos, { items: editLines.slice(1) }, 'PATCH');
    assert.equal(removed.status, 200);
    assert.equal(removed.data.order.items.length, 2);
    assert.equal(removed.data.order.items[0].weight_value, 1.2);
    const manualMeat = await sale([{ menuItemId: menu.find(i => i.name === 'Beef Steak').id, qty: 1,
      manualPrice: true, unitPriceCents: 60000, weightValue: 0.5, weightUnit: 'kg' }]);
    assert.equal(manualMeat.status, 201);
    assert.equal(manualMeat.data.total_cents, 38800);
    assert.equal(manualMeat.data.items[0].manual_price, 0);
    assert.equal(manualMeat.data.items[0].weight_value, null);
    // Staff can no longer add dishes from the POS; only the owner can.
    const staffAdd = await app.request('/api/menu/requests', pos, {
      name: 'Daily Fish', category: 'Seafood', priceCents: 0, pricingMode: 'weight',
    });
    assert.equal(staffAdd.status, 403);
    const added = await app.request('/api/admin/menu', owner, {
      name: 'Daily Fish', category: 'Seafood', priceCents: 0, pricingMode: 'weight', prepStation: 'kitchen',
      description: 'Catch of the day, grilled or fried.',
    });
    assert.equal(added.status, 201);
    assert.equal(added.data.pricing_mode, 'weight');
    assert.equal(added.data.status, 'approved');
    const posMenu = (await app.request('/api/menu', pos)).data;
    assert.equal(posMenu.items.find(i => i.name === 'Daily Fish').description, 'Catch of the day, grilled or fried.');
    const adminItem = (await app.request('/api/admin/menu', owner)).data.find(i => i.name === 'Daily Fish');
    const describedEdit = await app.request(`/api/admin/menu/${adminItem.id}`, owner, {
      expectedVersion: adminItem.version, name: 'Daily Fish', category: 'Seafood', priceCents: 0,
      pricingMode: 'weight', sendsToKitchen: true, description: 'Fresh catch, ask the kitchen which fish.',
    }, 'PATCH');
    assert.equal(describedEdit.status, 200);
    assert.equal((await app.request('/api/menu', pos)).data.items.find(i => i.name === 'Daily Fish').description, 'Fresh catch, ask the kitchen which fish.');
    const unweighed = await sale([{ menuItemId: fish.id, qty: 1, unitPriceCents: 42000,
      weightValue: null, weightUnit: null }]);
    assert.equal(unweighed.status, 400, 'a by-weight sale needs its weight: that weight leaves stock');
    assert.match(unweighed.data.error, /weight/);
    const report = (await app.request('/api/admin/day', owner)).data;
    assert.equal(report.topItems.find(i => i.name === 'Grilled Pompano').revenue_cents, 78000);
    assert.equal((await app.request(`/api/orders/${saved.data.id}/void`, pos, { reason: 'Cancelled' })).status, 200);
  } finally { await app.close(); }
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import { launch } from './support/server.mjs';
import { paperLinks, stockBooks } from '../inventory-catalog.js';
import { rairockMenu } from '../rairock-menu.js';
import { seedPaperStock } from '../stock-seed.js';

const rows = Object.values(stockBooks).flatMap((b) => Object.values(b).flat());
async function fixture(run) {
  const app = await launch({ paperStock: true });
  try {
    const owner = await app.login('admin');
    const ok = async (url, body, method) => { const r = await app.request(url, owner, body, method); assert.ok(r.status < 300, JSON.stringify(r)); return r.data; };
    await run({ app, owner, ok, items: await ok('/api/inventory'), menu: (await ok('/api/menu')).items });
  } finally { await app.close(); }
}

test('every paper link names a real dish and a real paper row, once', () => {
  assert.equal(new Set(rows.map((n) => n.toLowerCase())).size, rows.length, 'stock names are unique');
  for (const [category, dish, stock] of paperLinks) {
    assert.ok(rairockMenu.some((m) => m.category === category && m.name === dish && m.priceCents > 0), dish);
    assert.ok(rows.includes(stock), stock);
  }
  assert.equal(new Set(paperLinks.map(([, d]) => d)).size, paperLinks.length);
  assert.equal(new Set(paperLinks.map(([, , s]) => s)).size, paperLinks.length);
});

test('a new database has every paper item, uncounted at 0, and selling takes the linked stock out', () => fixture(async ({ app, owner, ok, items, menu }) => {
  assert.equal(items.length, rows.length);
  assert.ok(items.every((i) => i.quantity === 0 && i.needsCount && !i.low && i.unit_open));
  const find = (name) => items.find((i) => i.name === name), dish = (name) => menu.find((m) => m.name === name);
  assert.equal(find('Coke Can').unit, 'cans'); assert.equal(find('Panga').unit, 'g');
  assert.deepEqual(find('SML').used_in, ['San Mig Light']);
  await ok('/api/inventory/counts', { operationId: crypto.randomUUID(), entries: [{ itemId: find('SML').id, amount: 24 }, { itemId: find('Tapa').id, amount: 10 }, { itemId: find('Panga').id, amount: 5000 }] });
  await ok('/api/orders', { clientId: 'paper-sale', deferredPayment: true, items: [
    { menuItemId: dish('San Mig Light').id, qty: 2 }, { menuItemId: dish('Beef Tapa').id, qty: 1 }, { menuItemId: dish('Bulalo').id, qty: 1 },
    { menuItemId: dish('Grilled Panga').id, qty: 1, unitPriceCents: 45000, weightValue: 850, weightUnit: 'g' }] });
  const now = await ok('/api/inventory'), left = (name) => now.find((i) => i.name === name).quantity;
  assert.deepEqual([left('SML'), left('Tapa'), left('Panga'), left('Bulalo')], [22, 9, 4150, -1], 'an uncounted item never blocks a sale');
  assert.ok((await ok('/api/admin/inventory/reconciliation')).every((r) => r.difference === 0));
  // The list looks everything up at once; it must say the same as an item read on its own.
  const { days, ...listed } = (await ok('/api/inventory/sheet')).items.find((i) => i.name === 'Tapa'), plain = now.find((i) => i.name === 'Tapa');
  assert.deepEqual(listed, plain);
  const alone = await ok(`/api/inventory/${plain.id}/threshold`, { operationId: crypto.randomUUID(), expectedVersion: plain.version, threshold: 0 });
  assert.deepEqual({ ...alone, version: 0, updated_at: '', updated_by: '' }, { ...plain, version: 0, updated_at: '', updated_by: '' });
}));

test('the unit can be corrected until the first count, never under a dish that takes out pieces', () => fixture(async ({ app, owner, ok, items }) => {
  const find = (name) => items.find((i) => i.name === name), patch = (name, unit) => app.request(`/api/admin/inventory/${find(name).id}`, owner, { unit }, 'PATCH');
  const rice = await patch('Rice for Customer', 'kg');
  assert.equal(rice.status, 200, JSON.stringify(rice)); assert.equal(rice.data.unit, 'kg'); assert.equal(rice.data.unit_open, true);
  assert.equal((await patch('SML', 'cans')).status, 200);
  assert.equal((await patch('Tapa', 'g')).status, 409);
  assert.equal((await patch('Panga', 'pcs')).status, 409);
  assert.equal((await patch('Egg', ' ')).status, 400);
  await ok('/api/inventory/counts', { operationId: crypto.randomUUID(), entries: [{ itemId: find('Egg').id, amount: 0 }] });
  assert.equal((await patch('Egg', 'trays')).status, 400, 'counted, even at 0');
}));

test('loading the paper items leaves existing stock, removed items and set dishes alone, and happens once', async () => {
  const app = await launch();
  let db;
  try {
    const owner = await app.login('admin'), ok = async (...a) => { const r = await app.request(a[0], owner, a[1], a[2]); assert.ok(r.status < 300, JSON.stringify(r)); return r.data; };
    assert.equal((await ok('/api/inventory')).length, 0, 'PAPER_STOCK=off');
    const sml = await ok('/api/inventory/items', { name: 'sml', unit: 'cases', quantity: 7, threshold: 2, category: 'Beers' });
    const gone = await ok('/api/inventory/items', { name: 'Tapa', unit: 'pcs', quantity: 1, threshold: 0, category: 'Beef' });
    await ok(`/api/admin/inventory/${gone.id}`, { operationId: crypto.randomUUID(), expectedVersion: gone.version }, 'DELETE');
    const menu = (await ok('/api/menu')).items, id = (name) => menu.find((m) => m.name === name).id;
    await ok(`/api/admin/recipes/${id('Bulalo')}`, { ingredients: [] }, 'PUT');
    await ok(`/api/admin/recipes/${id('Calamari')}`, { ingredients: [{ inventoryItemId: sml.id, qty: 3 }] }, 'PUT');
    db = new DatabaseSync(path.join(app.dir, 'rairock.db'));
    const done = seedPaperStock(db);
    assert.equal(done.created, rows.length - 2);
    assert.equal(seedPaperStock(db), null, 'only once');
    const all = await ok('/api/inventory');
    const kept = all.find((i) => i.id === sml.id);
    assert.deepEqual([kept.quantity, kept.unit, kept.threshold], [7, 'cases', 2]);
    assert.ok(!all.some((i) => i.name === 'Tapa'), 'a removed item stays removed');
    const recipes = await ok('/api/admin/recipes'), of = (name) => recipes.filter((r) => r.menu_item_id === id(name)).map((r) => [r.name, r.qty]);
    assert.deepEqual([of('Bulalo'), of('Calamari'), of('San Mig Light'), of('Beef Tapa')], [[], [['sml', 3]], [], []]);
    assert.deepEqual(of('San Mig Pilsen'), [['Pilsen', 1]]);
  } finally { db?.close(); await app.close(); }
});

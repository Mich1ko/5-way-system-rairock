import test from 'node:test';
import assert from 'node:assert/strict';
import { launch } from './support/server.mjs';
import { stockBooks, suggestedKind, suggestedUnit, weighedStock } from '../inventory-catalog.js';
import { rairockMenu } from '../rairock-menu.js';

const op = () => crypto.randomUUID();
async function fixture(run) {
  const app = await launch({ typedPrices: true });
  try {
    const owner = await app.login('admin'), pos = await app.login('pos');
    const request = (url, body, method, cookie = owner) => app.request(url, cookie, body, method);
    const ok = async (...args) => { const r = await request(...args); assert.ok(r.status < 300, JSON.stringify(r)); return r.data; };
    const stock = (name, quantity, unit, extra = {}) => ok('/api/inventory/items', { name, unit, quantity, threshold: 0, category: 'Seafoods Product', ...extra });
    const balance = async (id) => (await ok('/api/inventory')).find((i) => i.id === id);
    const reconciled = async () => assert.ok((await ok('/api/admin/inventory/reconciliation')).every((r) => r.difference === 0));
    const menu = (await ok('/api/menu')).items;
    await run({ app, owner, pos, request, ok, stock, balance, reconciled, menu });
  } finally { await app.close(); }
}
const group = (menu, name) => menu.filter((m) => m.category === `${name} (By Weight)`);

test('every weighed menu group points at a paper row that is suggested in grams', () => {
  const rows = Object.values(stockBooks).flatMap((b) => Object.entries(b).flatMap(([c, names]) => names.map((n) => [n, c])));
  const groups = new Set(rairockMenu.filter((m) => m.pricingMode === 'weight').map((m) => m.category));
  for (const [category, name] of Object.entries(weighedStock)) {
    assert.ok(groups.has(category), category);
    assert.equal(suggestedUnit(rows.find(([n]) => n === name)[1], name), 'g', name);
  }
  assert.deepEqual([...groups].filter((g) => !weighedStock[g]), ['Lapu (By Weight)', 'Barilis (By Weight)'], 'Lapu has two paper rows and Barilis has none, so staff choose');
  assert.equal(suggestedKind('Beef', 'Tapa'), 'portion');
  assert.equal(suggestedKind('Others for Kitchen', 'Trash Bag'), 'supply');
  assert.equal(suggestedKind('Others for Kitchen', 'Rice for Customer'), 'ingredient');
});

test('linking a weighed group makes stock follow the scale, whatever price is typed, and leaves set dishes alone', () => fixture(async ({ request, ok, stock, balance, reconciled, menu }) => {
  const panga = await stock('Panga', 10000, 'g'), kilos = await stock('Kitong', 5, 'kg'), pieces = await stock('Buntot', 12, 'pcs'), oil = await stock('Oil', 1000, 'mL');
  const [first, second, third] = group(menu, 'Tuna Panga'), kitong = group(menu, 'Kitong')[0];
  await ok(`/api/admin/recipes/${first.id}`, { ingredients: [{ inventoryItemId: panga.id, qty: 1100, basis: 'kg' }] }, 'PUT');
  await ok(`/api/admin/recipes/${second.id}`, { ingredients: [{ inventoryItemId: oil.id, qty: 20 }] }, 'PUT');
  const wrong = await request('/api/inventory/weighed-links', { operationId: op(), category: 'Tuna Buntot (By Weight)', inventoryItemId: pieces.id });
  assert.equal(wrong.status, 400); assert.match(wrong.data.error, /counted in pcs/);
  const linked = await ok('/api/inventory/weighed-links', { operationId: op(), category: first.category, inventoryItemId: panga.id });
  assert.deepEqual(linked.skipped, [first.name]); assert.deepEqual(new Set(linked.linked), new Set([second.name, third.name]));
  await ok('/api/inventory/weighed-links', { operationId: op(), category: kitong.category, inventoryItemId: kilos.id });
  const sale = await ok('/api/orders', { clientId: 'weighed', deferredPayment: true, items: [
    { menuItemId: second.id, qty: 1, unitPriceCents: 45000, weightValue: 850, weightUnit: 'g' },
    { menuItemId: third.id, qty: 2, unitPriceCents: 99900, weightValue: 0.5, weightUnit: 'kg' },
    { menuItemId: kitong.id, qty: 1, unitPriceCents: 30000, weightValue: 620, weightUnit: 'g' } ] });
  assert.equal(sale.total_cents, 45000 + 2 * 99900 + 30000, 'the typed prices are the prices');
  assert.equal((await balance(panga.id)).quantity, 10000 - 850 - 1000); assert.equal((await balance(kilos.id)).quantity, 4.38);
  assert.equal((await balance(oil.id)).quantity, 980, 'the other ingredient stays on the dish');
  await reconciled();
}));

test('a linked ingredient without an amount takes nothing out until it is entered', () => fixture(async ({ request, ok, stock, balance, menu }) => {
  const salt = await stock('Salt', 500, 'g'), dish = menu.find((m) => m.price_cents > 0);
  await ok(`/api/admin/recipes/${dish.id}`, { ingredients: [{ inventoryItemId: salt.id, qty: 0 }] }, 'PUT');
  assert.equal((await request(`/api/admin/recipes/${dish.id}`, { mode: 'packaged', ingredients: [{ inventoryItemId: salt.id, qty: 0 }] }, 'PUT')).status, 400);
  await ok('/api/orders', { clientId: 'no-amount', deferredPayment: true, items: [{ menuItemId: dish.id, qty: 3 }] });
  assert.equal((await balance(salt.id)).quantity, 500);
  assert.deepEqual((await balance(salt.id)).used_in, [dish.name]);
}));

test('prepping portions adds them, takes their ingredients out once, and counts as usage', () => fixture(async ({ request, ok, stock, balance, reconciled }) => {
  const beef = await stock('Beef', 5000, 'g'), salt = await stock('Salt', 100, 'g'), tapa = await stock('Tapa', 2, 'portions');
  assert.equal(tapa.kind, 'portion');
  const list = (ingredients, extra = {}) => ({ operationId: op(), expectedVersion: undefined, ingredients, ...extra });
  const version = async (id) => (await balance(id)).version;
  await ok(`/api/inventory/prep/${tapa.id}`, list([{ inventoryItemId: beef.id, qty: 180 }, { inventoryItemId: salt.id, qty: 0 }], { expectedVersion: await version(tapa.id) }), 'PUT');
  assert.equal((await request(`/api/inventory/prep/${tapa.id}`, list([{ inventoryItemId: tapa.id, qty: 1 }], { expectedVersion: await version(tapa.id) }), 'PUT')).status, 400, 'a portion is not made from itself');
  const body = { operationId: op(), expectedVersion: await version(tapa.id), kind: 'prepped', amount: 12, unit: 'portions' };
  await ok(`/api/inventory/${tapa.id}/stock`, body); await ok(`/api/inventory/${tapa.id}/stock`, body);
  assert.equal((await balance(tapa.id)).quantity, 14); assert.equal((await balance(beef.id)).quantity, 5000 - 12 * 180); assert.equal((await balance(salt.id)).quantity, 100);
  assert.equal((await request(`/api/inventory/${beef.id}/stock`, { kind: 'prepped', amount: 1 })).status, 400, 'only portions are prepped');
  const seen = (await ok('/api/inventory/insights')).items.find((i) => i.id === beef.id);
  assert.equal(seen.used, 2160); assert.deepEqual(seen.used_in, ['Tapa (prep)']);
  const removed = await request(`/api/admin/inventory/${beef.id}`, { expectedVersion: await version(beef.id) }, 'DELETE');
  assert.equal(removed.status, 409); assert.match(removed.data.error, /used to prep Tapa/);
  await reconciled();
}));

test('pieces weighed in are sold by their own weight, never twice, and come back only when not cooked', () => fixture(async ({ app, request, ok, stock, balance, reconciled, menu, pos }) => {
  const refused = await request('/api/inventory/items', { name: 'Eggs', unit: 'pcs', quantity: 1, threshold: 0, byPiece: true }); assert.equal(refused.status, 400);
  const kitong = await stock('Kitong', 0, 'g', { byPiece: true }), dish = group(menu, 'Kitong')[0];
  await ok('/api/inventory/weighed-links', { operationId: op(), category: dish.category, inventoryItemId: kitong.id });
  assert.equal((await request(`/api/inventory/${kitong.id}/stock`, { kind: 'received', amount: 500 })).status, 400, 'deliveries are weighed piece by piece');
  const arrive = { operationId: op(), expectedVersion: (await balance(kitong.id)).version, weights: [620, 540, 710] };
  await ok(`/api/inventory/${kitong.id}/pieces`, arrive); await ok(`/api/inventory/${kitong.id}/pieces`, arrive);
  assert.equal((await balance(kitong.id)).quantity, 1870); assert.deepEqual((await balance(kitong.id)).pieces, { count: 3, grams: 1870 });
  const offered = async () => (await ok(`/api/menu-pieces/${dish.id}`, undefined, 'GET', pos)).pieces;
  const [p540, p620, p710] = await offered(); assert.deepEqual([p540, p620, p710].map((p) => p.grams), [540, 620, 710]);
  const line = (piece, extra = {}) => ({ menuItemId: dish.id, qty: 1, unitPriceCents: 38000, weightValue: 1, weightUnit: 'g', pieceId: piece.id, ...extra });
  const order = (clientId, items) => request('/api/orders', { clientId, deferredPayment: true, items });
  assert.equal((await order('twice', [line(p540), line(p540)])).status, 400); assert.equal((await order('two', [line(p540, { qty: 2 })])).status, 400);
  assert.equal((await balance(kitong.id)).quantity, 1870, 'a refused order changes nothing');

  const sale = await order('piece', [line(p540), line(p620)]); assert.equal(sale.status, 201, JSON.stringify(sale.data));
  assert.deepEqual(sale.data.items.map((i) => [i.weight_value, i.weight_unit, i.unit_price_cents]), [[540, 'g', 38000], [620, 'g', 38000]], 'the piece sets the weight, the cashier the price');
  assert.equal((await balance(kitong.id)).quantity, 710); assert.deepEqual((await offered()).map((p) => p.id), [p710.id]);
  assert.equal((await order('sold', [line(p540)])).status, 400, 'a sold piece is not sold again');

  // The price of a piece may change on the order; its weight may not. Taking one off before cooking returns it.
  const [a, b] = sale.data.items, keep = (i, extra = {}) => ({ id: i.id, menuItemId: dish.id, qty: 1, unitPriceCents: i.unit_price_cents, weightValue: i.weight_value, weightUnit: 'g', ...extra });
  assert.equal((await request(`/api/orders/${sale.data.id}`, { items: [keep(a, { weightValue: 500 }), keep(b)] }, 'PATCH')).status, 400);
  await ok(`/api/orders/${sale.data.id}`, { items: [keep(a, { unitPriceCents: 40000 }), line(p710)] }, 'PATCH');
  assert.equal((await balance(kitong.id)).quantity, 620); assert.deepEqual((await offered()).map((p) => p.id), [p620.id]);

  // Once cooking, a void wastes the fish: neither the grams nor the pieces come back.
  await ok(`/api/orders/${sale.data.id}/kitchen`, { status: 'preparing' }, 'PATCH', await app.login('kitchen'));
  await ok(`/api/orders/${sale.data.id}/void`, { reason: 'Customer left' });
  assert.equal((await balance(kitong.id)).quantity, 620); assert.deepEqual((await balance(kitong.id)).pieces, { count: 1, grams: 620 });

  // Not cooked: the void returns both. A sale typed by weight still works.
  const other = await order('again', [line(p620)]); await ok(`/api/orders/${other.data.id}/void`, { reason: 'Wrong table' });
  assert.deepEqual((await balance(kitong.id)).pieces, { count: 1, grams: 620 }); assert.equal((await balance(kitong.id)).quantity, 620);
  assert.equal((await order('typed', [{ menuItemId: dish.id, qty: 1, unitPriceCents: 10000, weightValue: 100, weightUnit: 'g' }])).status, 201);

  // Weighing what is already on the books adds pieces, not stock; a spoiled piece is waste, a miscount is not.
  await ok(`/api/inventory/${kitong.id}/pieces`, { operationId: op(), expectedVersion: (await balance(kitong.id)).version, weights: [400], alreadyCounted: true });
  assert.equal((await balance(kitong.id)).quantity, 520); assert.equal((await balance(kitong.id)).pieces.grams, 1020);
  const [p400] = await offered();
  assert.equal((await request(`/api/inventory/pieces/${p400.id}/remove`, { operationId: op(), reason: ' ' })).status, 400);
  await ok(`/api/inventory/pieces/${p400.id}/remove`, { operationId: op(), reason: 'Spoiled' });
  assert.equal((await balance(kitong.id)).quantity, 120);
  assert.equal((await ok(`/api/inventory/history?itemId=${kitong.id}&kind=waste`)).rows[0].waste_quantity, 400);
  await reconciled();
}));

test('the cashier needs a staff code to change pieces, prep lists and weighed links; the waiter cannot', () => fixture(async ({ app, request, ok, stock, balance, pos }) => {
  const fish = await stock('Pompano', 0, 'kg', { byPiece: true }), waiter = await app.login('waiter'), body = { operationId: op(), expectedVersion: fish.version, weights: [800] };
  for (const [url, method] of [[`/api/inventory/${fish.id}/pieces`, 'POST'], ['/api/inventory/pieces/1/remove', 'POST'], [`/api/inventory/prep/${fish.id}`, 'PUT'], ['/api/inventory/weighed-links', 'POST']]) {
    const till = await request(url, body, method, pos); assert.ok(till.data.needsCode, `${url} ${JSON.stringify(till)}`);
    assert.equal((await request(url, body, method, waiter)).status, 403, url);
  }
  await ok(`/api/inventory/${fish.id}/pieces`, body); assert.equal((await balance(fish.id)).quantity, 0.8, 'stock kept in kg');
}));

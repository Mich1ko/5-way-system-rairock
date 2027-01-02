import test from 'node:test';
import assert from 'node:assert/strict';
import { io } from 'socket.io-client';
import { launch } from './support/server.mjs';
import { kitchenSlipBytes } from '../receipt-printing.js';

test('recipes deduct once, preserve captured quantities on recipe changes, and return stock on edits and voids', async () => {
  const app = await launch();
  try {
    const owner = await app.login('admin'), pos = await app.login('pos');
    const request = (url, body, method) => app.request(url, owner, body, method);
    const menu = (await request('/api/menu')).data.items.filter(m => m.pricing_mode === 'fixed').slice(0, 2);
    const stock = (await request('/api/inventory/items', { name: 'Recipe fish', unit: 'kg', quantity: 10, threshold: 1 })).data;
    for (const m of menu) assert.equal((await request(`/api/admin/recipes/${m.id}`, { ingredients: [{ inventoryItemId: stock.id, qty: 0.25 }] }, 'PUT')).status, 200);
    assert.equal((await app.request('/api/admin/recipes', pos)).status, 403);
    assert.equal((await request(`/api/admin/recipes/${menu[0].id}`, { ingredients: [{ inventoryItemId: stock.id, qty: 0.00001 }] }, 'PUT')).status, 400);
    const body = { clientId: 'recipe-sale', items: menu.map(m => ({ menuItemId: m.id, qty: 2 })) };
    const sale = (await request('/api/orders', body)).data;
    const quantity = async () => (await request('/api/inventory')).data.find(i => i.id === stock.id).quantity;
    assert.equal(await quantity(), 9);
    assert.equal((await request('/api/orders', body)).data.id, sale.id);
    assert.equal(await quantity(), 9);
    await request(`/api/admin/recipes/${menu[0].id}`, { ingredients: [{ inventoryItemId: stock.id, qty: 2 }] }, 'PUT');
    const edit = await request(`/api/orders/${sale.id}`, { stockReason:'Unused ingredients recovered', stockReturns:sale.items.map((i,n)=>({lineId:i.id,inventoryItemId:stock.id,quantity:n===0?0.25:0.5})), expectedVersion: sale.version, items: [{ id: sale.items[0].id, menuItemId: sale.items[0].menu_item_id, qty: 1 }] }, 'PATCH');
    assert.equal(edit.status, 200, JSON.stringify(edit.data));
    assert.equal(await quantity(), 9.75);
    assert.equal((await request(`/api/orders/${sale.id}`, { expectedVersion: sale.version, items: body.items }, 'PATCH')).status, 409);
    assert.equal((await request(`/api/orders/${sale.id}/void`, { reason: 'Recipe test', stockReason:'Unused ingredients recovered',stockReturns:[{lineId:sale.items[0].id,inventoryItemId:stock.id,quantity:0.25}] })).status, 200);
    assert.equal(await quantity(), 10);
    assert.equal((await request(`/api/orders/${sale.id}/void`, { reason: 'Replay' })).status, 409);
    assert.equal(await quantity(), 10);
    const log = (await request('/api/admin/inventory')).data.log;
    assert.ok(log.some(r => r.kind === 'sold'));
    assert.ok(log.some(r => r.kind === 'returned'));
    // A sale that had no recipe must not acquire a deduction retrospectively on edit.
    await request(`/api/admin/recipes/${menu[1].id}`, { ingredients: [] }, 'PUT');
    const noRecipe = (await request('/api/orders', { clientId: 'no-recipe-sale', items: [{ menuItemId: menu[1].id, qty: 1 }] })).data;
    await request(`/api/admin/recipes/${menu[1].id}`, { ingredients: [{ inventoryItemId: stock.id, qty: 1 }] }, 'PUT');
    await request(`/api/orders/${noRecipe.id}`, { items: [{ id: noRecipe.items[0].id, menuItemId: menu[1].id, qty: 2 }] }, 'PATCH');
    assert.equal(await quantity(), 10);
  } finally { await app.close(); }
});

test('item cooking states, pickup alerts and menu edits preserve the original portion workflow', async () => {
  const app = await launch();
  try {
    const owner = await app.login('admin'), pos = await app.login('pos'), kitchen = await app.login('kitchen');
    const request = (url, body, method) => app.request(url, owner, body, method);
    const menu = (await request('/api/admin/menu')).data;
    const portion = menu.find(m => m.pricing_mode === 'weight'), fixed = menu.find(m => m.sends_to_kitchen && m.pricing_mode === 'fixed');
    const sale = (await request('/api/orders', { clientId: 'item-cooking', items: [
      { menuItemId: portion.id, qty: 1, manualPrice: true, unitPriceCents: 45000, weightValue: 650, weightUnit: 'g' },
      { menuItemId: fixed.id, qty: 1 },
    ] })).data;
    const item = sale.items.find(i => i.menu_item_id === portion.id);
    const path = `/api/orders/${sale.id}/items/${item.id}/kitchen`;
    assert.equal((await app.request(path, pos, { state: 'ready' }, 'PATCH')).status, 403);
    let update = await app.request(path, kitchen, { state: 'cooking' }, 'PATCH');
    assert.equal(update.status, 200); assert.equal(update.data.kitchen_status, 'preparing');
    assert.ok(update.data.items.find(i => i.id === item.id).kitchen_started_at);
    update = await app.request(path, kitchen, { state: 'ready' }, 'PATCH');
    assert.equal(update.data.kitchen_status, 'preparing');
    assert.equal((await app.request('/api/pos/ready', pos)).data.length, 0);
    const other = sale.items.find(i => i.id !== item.id);
    update = await app.request(`/api/orders/${sale.id}/items/${other.id}/kitchen`, kitchen, { state: 'ready' }, 'PATCH');
    assert.equal(update.data.kitchen_status, 'preparing');
    assert.equal((await app.request('/api/kitchen/tickets', kitchen)).data.length, 1);
    assert.equal((await app.request('/api/pos/ready', pos)).data.length, 0);
    update = await app.request(`/api/orders/${sale.id}/kitchen`, kitchen, { status: 'ready' }, 'PATCH');
    assert.equal(update.data.kitchen_status, 'ready');
    const pickups = (await app.request('/api/pos/ready', pos)).data;
    assert.equal(pickups.length, 1); assert.ok(pickups[0].items.some(i => i.name.includes('650 g')));
    const changed = await request(`/api/orders/${sale.id}`, { items: update.data.items.map(i => ({ id: i.id, menuItemId: i.menu_item_id, qty: i.id === item.id ? 2 : 1 })) }, 'PATCH');
    assert.equal(changed.status, 200); assert.equal(changed.data.order.kitchen_status, 'new');
    assert.equal(changed.data.order.items.find(i => i.id === item.id).kitchen_ready_at, null);
    assert.equal((await app.request('/api/pos/ready', pos)).data.length, 0);
    const updatedMenu = await request(`/api/admin/menu/${portion.id}`, { expectedVersion: portion.version, name: 'Fresh portion test', category: portion.category, pricingMode: 'weight', priceCents: 0, sendsToKitchen: true }, 'PATCH');
    assert.equal(updatedMenu.status, 200, JSON.stringify(updatedMenu.data));
    assert.equal((await request('/api/admin/day')).data.orders[0].items.find(i => i.id === item.id).name, portion.name);
  } finally { await app.close(); }
});

test('table heatmap counts a party once and owner password changes require the current password', async () => {
  const app = await launch();
  try {
    const owner = await app.login('admin'), pos = await app.login('pos');
    const request = (url, body, method) => app.request(url, owner, body, method);
    const m = (await request('/api/menu')).data.items.find(i => i.pricing_mode === 'fixed');
    const seatedAt = new Date().toISOString();
    for (let n = 0; n < 2; n++) await request('/api/orders', { clientId: `heat:${n}`, table: { tableId: 1, guests: 3, seatedAt }, items: [{ menuItemId: m.id, qty: 1 }] });
    let heat = (await request('/api/admin/table-heat?days=1')).data.tables.find(t => t.id === 1);
    assert.equal(heat.seatings, 1); assert.equal(heat.guests, 3); assert.equal(heat.timed, 0);
    await request('/api/tables/1/bill-out', {});
    heat = (await request('/api/admin/table-heat?days=1')).data.tables.find(t => t.id === 1);
    assert.equal(heat.seatings, 1); assert.equal(heat.timed, 1);
    assert.equal((await request('/api/admin/table-heat?days=367')).status, 400);
    assert.equal((await app.request('/api/admin/password', pos, { current: 'test-password', password: 'new-owner-password' })).status, 403);
    assert.equal((await request('/api/admin/password', { current: 'wrong', password: 'new-owner-password' })).status, 403);
    assert.equal((await request('/api/admin/password', { current: 'test-password', password: 'new-owner-password' })).status, 200);
    assert.equal((await app.request('/api/login', '', { role: 'admin', secret: 'test-password' })).status, 401);
    assert.equal((await app.request('/api/login', '', { role: 'admin', secret: 'new-owner-password' })).status, 200);
  } finally { await app.close(); }
});

test('owner terminal mirrors receive kitchen updates without counting as a physical kitchen', async () => {
  const app = await launch(); const sockets = [];
  try {
    const owner = await app.login('admin');
    const connect = async mirror => {
      const socket = io(app.base, { auth: { store: 'rairock', screen: 'kitchen', mirror }, extraHeaders: { cookie: owner }, transports: ['websocket'] });
      sockets.push(socket); socket.on('screen.check', answer => answer({})); await new Promise((resolve, reject) => { socket.once('connect', resolve); socket.once('connect_error', reject); }); return socket;
    };
    await connect(true);
    assert.equal((await app.request('/api/admin/screens', owner)).data.kitchen, 0);
    await connect(false);
    assert.equal((await app.request('/api/admin/screens', owner)).data.kitchen, 1);
    assert.equal((await app.request('/api/pos/kitchen-screens', owner)).data.screens, 1);
    assert.equal((await fetch(`${app.base}/rairock/terminal/all`, { redirect: 'manual' })).status, 302);
  } finally { sockets.forEach(s => s.disconnect()); await app.close(); }
});

test('Windows kitchen slips keep portion weights and omit prices and non-kitchen items', () => {
  const bytes = kitchenSlipBytes({ receipt_no: 42, table_name: 'Table 1', created_at: new Date().toISOString(),
    items: [{ name: 'Pompano', weight_value: 650, weight_unit: 'g', qty: 1, unit_price_cents: 45000 },
      { name: 'Bottled water', qty: 1, sends_to_kitchen: 0, unit_price_cents: 3000 }] });
  const text = bytes.subarray(11).toString('ascii');
  assert.match(text, /KITCHEN ORDER/); assert.match(text, /650 g/); assert.match(text, /Order #42/);
  assert.ok(!text.includes('450') && !text.includes('Bottled water'));
  assert.ok(text.split('\n').every(s => s.length <= 32));
});

import assert from 'node:assert/strict';
import test from 'node:test';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { io } from 'socket.io-client';
import { launch } from './support/server.mjs';

test('kitchen progress follows active table tickets and broadcasts to cashiers', async () => {
  const app = await launch(); let socket;
  try {
    const { request, login } = app;
    const owner = await login('admin'), pos = await login('pos'), kitchen = await login('kitchen');
    const table = (await request('/api/tables', pos)).data[0];
    const menu = (await request('/api/menu', pos)).data.items;
    const meal = menu.find(i => i.pricing_mode === 'fixed' && i.sends_to_kitchen), drink = menu.find(i => i.pricing_mode === 'fixed' && i.prep_station==='none' && /beer|liquor/i.test(i.category));
    const party = { tableId: table.id, guests: 2, seatedAt: new Date().toISOString() };
    const sale = async (id, item = meal) => (await request('/api/orders', pos, { clientId: id, table: party, items: [{ menuItemId: item.id, qty: 1 }] })).data;
    const progress = async () => (await request('/api/tables', pos)).data[0].party.kitchen;
    const first = await sale('kitchen-first');
    assert.deepEqual(await progress(), { waiting: 1, preparing: 0, ready: 0, total: 1, status: 'waiting' });
    socket = io(app.base, { auth: { store: 'rairock' }, extraHeaders: { cookie: pos }, transports: ['websocket'], reconnection: false });
    await new Promise((resolve, reject) => { socket.once('connect', resolve); socket.once('connect_error', reject); });
    const event = new Promise((resolve, reject) => { const timer = setTimeout(() => reject(Error('No table notification')), 5000); socket.once('tables.updated', () => { clearTimeout(timer); resolve(); }); });
    assert.equal((await request(`/api/orders/${first.id}/kitchen`, kitchen, { status: 'preparing' }, 'PATCH')).status, 200);
    await event;
    assert.equal((await progress()).status, 'preparing');
    await request(`/api/orders/${first.id}/kitchen`, kitchen, { status: 'ready' }, 'PATCH');
    assert.equal((await progress()).status, 'ready');
    assert.ok((await request('/api/tables', pos)).data[0].party, 'Ready must not release the table');
    const drinks = await sale('kitchen-drink', drink);
    assert.equal(drinks.kitchen_status, 'none', 'drinks are served by the waiter, not cooked');
    assert.equal((await progress()).total, 1);
    assert.equal((await request(`/api/orders/${drinks.id}/kitchen`,kitchen,{status:'ready'},'PATCH')).status,409,'a drinks-only order is never a kitchen ticket');
    const extra = await sale('kitchen-extra');
    assert.equal((await progress()).status, 'partly_ready');
    assert.equal((await progress()).ready, 1);
    await request(`/api/orders/${extra.id}/void`, pos, { reason: 'Cancelled extra' });
    assert.equal((await progress()).status, 'ready');
    const adminTable = (await request('/api/admin/tables', owner)).data[0];
    assert.deepEqual(adminTable.party.kitchen, await progress());
    await request(`/api/tables/${table.id}/bill-out`, pos, {});
    assert.equal((await request('/api/tables', pos)).data[0].party, null);
    party.seatedAt = new Date().toISOString(); // the next guests
    const noKitchen = await sale('drink-only', drink);
    assert.ok(noKitchen.id);
    assert.equal((await progress()).status, 'none', 'a drinks-only table has nothing waiting in the kitchen');
  } finally { socket?.disconnect(); await app.close(); }
});

test('dated best sellers use Manila boundaries, exclude voids, and reflect edits', async () => {
  const app = await launch(); let db;
  try {
    const { request, login } = app;
    const owner = await login('admin'), pos = await login('pos');
    const create = async (name, priceCents) => (await request('/api/menu/requests', owner, { name, category: 'Seafood', priceCents })).data;
    const a = await create('Alpha meal', 10000), b = await create('Beta meal', 50000), c = await create('Charlie meal', 10000);
    const sell = async (id, item, qty) => (await request('/api/orders', pos, { clientId: id, items: [{ menuItemId: item.id, qty }] })).data;
    const before = await sell('before-boundary', b, 9);
    const first = await sell('at-boundary', a, 3), second = await sell('day-revenue', b, 1), tie = await sell('day-tie', c, 3);
    const after = await sell('after-boundary', b, 8), cancelled = await sell('day-void', b, 20);
    await request(`/api/orders/${cancelled.id}/void`, pos, { reason: 'Cancelled sale' });
    db = new DatabaseSync(path.join(app.dir, 'rairock.db'));
    const mark = db.prepare('UPDATE orders SET created_at = ? WHERE id = ?');
    mark.run('2026-10-20T15:59:59.999Z', before.id);
    for (const order of [first, second, tie, cancelled]) mark.run('2026-10-20T16:00:00.000Z', order.id);
    mark.run('2026-10-21T16:00:00.000Z', after.id);
    const daily = async date => (await request(`/api/admin/day?date=${date}`, owner)).data;
    const report = await daily('2026-10-21');
    assert.deepEqual(report.topItems.map(i => i.name), ['Alpha meal', 'Charlie meal', 'Beta meal']);
    assert.equal(report.summary.order_count, 3);
    assert.equal((await daily('2026-10-20')).topItems[0].qty, 9);
    assert.equal((await daily('2026-10-22')).topItems[0].qty, 8);
    assert.deepEqual((await daily('2026-10-19')).topItems, []);
    const edited = await request(`/api/orders/${second.id}`, owner, { items: [{ id: second.items[0].id, menuItemId: b.id, qty: 5 }] }, 'PATCH');
    assert.equal(edited.status, 200);
    assert.equal((await daily('2026-10-21')).topItems[0].name, 'Beta meal');
    await request(`/api/orders/${second.id}/void`, owner, { reason: 'Historical correction' });
    assert.equal((await daily('2026-10-21')).topItems.length, 2);
    assert.equal((await request('/api/admin/day?date=invalid', owner)).status, 400);
  } finally { db?.close(); await app.close(); }
});

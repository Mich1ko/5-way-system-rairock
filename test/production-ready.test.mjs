import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import express from 'express';
import { registerCloudPrinting } from '../cloud-printing.js';
import { backupProblem, clearOldAnswers, dailyBackup } from '../db-care.js';
import { clientBuildOf } from '../server-version.js';
import { inParts } from '../kpi-report.js';
import { raised } from '../price-rise.js';
import { launch } from './support/server.mjs';

// What a full review of the system found: each test is one way a busy night could go wrong.
const fixture = async (run) => {
  const app = await launch(), db = () => { const d = new DatabaseSync(path.join(app.dir, 'rairock.db')); d.exec('PRAGMA busy_timeout = 5000'); return d; };
  try {
    const owner = await app.login('admin'), pos = await app.login('pos'), waiter = await app.login('waiter'), kitchen = await app.login('kitchen'), inventory = await app.login('inventory');
    let n = 0;
    const dish = async (name, priceCents = 10000, extra = {}) => (await app.request('/api/menu/requests', owner, { name, category: 'Seafood', priceCents, sendsToKitchen: true, ...extra })).data;
    const order = (cookie, items, extra = {}) => app.request('/api/orders', cookie, { clientId: `t-${++n}`, deferredPayment: true, items, ...extra });
    // A request with headers of its own (staff codes, screens).
    const raw = async (url, { cookie = '', body, method, headers = {} } = {}) => {
      const r = await fetch(`${app.base}/rairock${url}`, { method: method ?? (body === undefined ? 'GET' : 'POST'), headers: { cookie, 'Content-Type': 'application/json', ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
      return { status: r.status, data: await r.json().catch(() => null), cookies: r.headers.getSetCookie() };
    };
    const sql = (text, ...args) => { const d = db(); try { return /^\s*select/i.test(text) ? d.prepare(text).all(...args) : d.prepare(text).run(...args); } finally { d.close(); } };
    const pay = async (table, cookie = pos, extra = {}) => { const bill = (await app.request(`/api/tables/${table}/bill`, cookie)).data, due = bill.orders.filter((o) => o.status === 'open').reduce((s, o) => s + o.total_cents, 0); return app.request(`/api/tables/${table}/pay-bill`, cookie, { clientId: `pay-${++n}`, expectedBill: bill.revision, expectedTotalCents: due, cashTenderedCents: due, ...extra }); };
    await run({ ...app, owner, pos, waiter, kitchen, inventory, dish, order, raw, sql, pay });
  } finally { await app.close(); }
};
const at = (tableId, seatedAt = new Date().toISOString(), guests = 2) => ({ table: { tableId, guests, seatedAt } });

test('odd sign-in requests are refused and never stop the server', () => fixture(async ({ raw, owner, pos }) => {
  const nasty = { toString: 1, valueOf: 1 };
  assert.equal((await raw('/api/passkeys/setup', { body: { code: nasty } })).status, 400);
  const { data } = await raw('/api/passkeys/login/options', { body: {} });
  assert.equal((await raw('/api/passkeys/login', { body: { challengeId: data.challengeId, response: { id: nasty } } })).status, 401);
  assert((await raw('/api/passkeys/register', { body: { challengeId: nasty } })).status < 500);
  assert.equal((await raw('/api/admin/passkeys/options', { cookie: owner, body: {}, headers: { Host: 'x' } })).status, 200);
  assert.notEqual((await raw('/api/pos/print', { cookie: pos, body: { printParts: nasty } })).status, 0);
  assert.equal((await raw('/healthz')).status, 200);
}));

test('a changed owner password signs every other device out and keeps the one that changed it', () => fixture(async ({ request, login, raw, owner }) => {
  const other = await login('admin');
  const made = (await request('/api/admin/accounts', owner, { name: 'Vic', role: 'viewer', password: 'vic-long-password' })).data;
  const vic = (await raw('/api/login', { body: { role: 'admin', secret: 'vic-long-password' } })).cookies.at(-1).split(';')[0];
  const changed = await raw('/api/admin/password', { cookie: owner, body: { current: 'test-password', password: 'a-new-long-password' } });
  assert.equal(changed.status, 200);
  const fresh = changed.cookies[0].split(';')[0];
  assert.equal((await request('/api/admin/day', other)).status, 401, 'the other device');
  assert.equal((await request('/api/admin/day', fresh)).status, 200, 'the device that changed it');
  assert.equal((await request('/api/admin/day', vic)).status, 200, 'someone else’s own account');
  assert.equal((await raw(`/api/admin/accounts/${made.id}/password`, { cookie: fresh, method: 'PUT', body: { password: 'vic-second-password' } })).status, 200);
  assert.equal((await request('/api/admin/day', vic)).status, 401, 'an account whose password was changed');
}));

test('a sale paid on the spot is never saved at a total the cashier didn’t see', () => fixture(async ({ request, pos, owner, dish, raw }) => {
  const fish = await dish('Price moves', 10000), body = { clientId: 'price', items: [{ menuItemId: fish.id, qty: 2 }], cashTenderedCents: 50000, expectedTotalCents: 20000 };
  const row = (await request('/api/admin/menu', owner)).data.find((i) => i.id === fish.id);
  assert.equal((await raw(`/api/admin/menu/${fish.id}`, { cookie: owner, method: 'PATCH', body: { expectedVersion: row.version, name: row.name, category: row.category, priceCents: 12500, pricingMode: 'fixed', sendsToKitchen: true } })).status, 200);
  const refused = await request('/api/orders', pos, body);
  assert.equal(refused.status, 409); assert.equal(refused.data.code, 'TOTAL_CHANGED'); assert.equal(refused.data.totalCents, 25000); assert.equal(refused.data.prices[fish.id], 12500);
  const saved = await request('/api/orders', pos, { ...body, expectedTotalCents: 25000 });
  assert.equal(saved.status, 201); assert.equal(saved.data.change_cents, 25000);
}));

test('the same order sent again is the same order; a changed one says which order was sent', () => fixture(async ({ request, pos, dish, sql }) => {
  const fish = await dish('Sent twice'), body = { clientId: 'twice', deferredPayment: true, createdAt: new Date(Date.now() - 60000).toISOString(), items: [{ menuItemId: fish.id, qty: 1 }], ...at(1) };
  const first = await request('/api/orders', pos, body);
  assert.equal(first.status, 201);
  const again = await request('/api/orders', pos, { ...body, createdAt: new Date().toISOString() });
  assert.equal(again.status, 200); assert.equal(again.data.id, first.data.id);
  const more = await request('/api/orders', pos, { ...body, items: [{ menuItemId: fish.id, qty: 3 }] });
  assert.equal(more.status, 409); assert.equal(more.data.code, 'ALREADY_SENT'); assert.equal(more.data.order.id, first.data.id); assert.match(more.data.error, /O-\d+/);
  assert.equal(sql('SELECT COUNT(*) AS n FROM orders')[0].n, 1);
}));

test('an order that arrives after its guests paid and left never lands on the next guests’ bill', () => fixture(async ({ request, pos, waiter, dish, order, pay }) => {
  const fish = await dish('Late order'), seatedAt = new Date(Date.now() - 3600000).toISOString(), items = [{ menuItemId: fish.id, qty: 1 }];
  await order(waiter, items, at(3, seatedAt)); await pay(3);
  const next = new Date().toISOString(); assert.equal((await order(waiter, items, at(3, next))).status, 201);
  const late = await order(waiter, items, { ...at(3, seatedAt), createdAt: new Date(Date.now() - 1800000).toISOString() });
  assert.equal(late.status, 409); assert.match(late.data.error, /already left/);
  assert.equal((await request('/api/tables/3/bill', pos)).data.orders.length, 1);
}));

test('an unpaid order from before midnight can still be changed and voided by the cashier; a paid one can’t', () => fixture(async ({ request, pos, dish, order, sql }) => {
  const fish = await dish('Past midnight'), items = [{ menuItemId: fish.id, qty: 1 }], old = new Date(Date.now() - 30 * 3600000).toISOString();
  const open = (await order(pos, items)).data, paid = (await request('/api/orders', pos, { clientId: 'old-paid', items, cashTenderedCents: 10000 })).data;
  sql('UPDATE orders SET created_at = ?, ordered_at = ? ', old, old);
  assert.equal((await request(`/api/orders/${open.id}`, pos, { items: [{ id: open.items[0].id, menuItemId: fish.id, qty: 2 }] }, 'PATCH')).status, 200);
  assert.equal((await request(`/api/orders/${open.id}/void`, pos, { reason: 'Left' })).status, 200);
  assert.equal((await request(`/api/orders/${paid.id}/void`, pos, { reason: 'Left' })).status, 403);
}));

test('an edited cash receipt still adds up: cash less change is the total', () => fixture(async ({ request, pos, dish }) => {
  const fish = await dish('Adds up'), sale = (await request('/api/orders', pos, { clientId: 'adds-up', items: [{ menuItemId: fish.id, qty: 2 }], cashTenderedCents: 50000 })).data;
  for (const qty of [3, 1, 2]) {
    const now = (await request(`/api/orders/${sale.id}`, pos)).data;
    const { data } = await request(`/api/orders/${sale.id}`, pos, { items: [{ id: now.items[0].id, menuItemId: fish.id, qty }] }, 'PATCH');
    assert.equal(data.order.cash_tendered_cents - data.order.change_cents, qty * 10000);
  }
}));

test('each shift shows the money it took, whichever shift the order was taken in', () => fixture(async ({ request, pos, dish, order, pay, sql }) => {
  const fish = await dish('Shift dish'), items = [{ menuItemId: fish.id, qty: 1 }];
  await order(pos, items, at(2));
  const quick = (await request('/api/orders', pos, { clientId: 'morning', items, cashTenderedCents: 10000 })).data;
  const ended = (await request('/api/pos/shifts/end', pos, {})).data.ended;
  assert.equal(ended.collected.cash_cents, 10000);
  await new Promise((r) => setTimeout(r, 20)); await pay(2);
  let { shifts } = (await request('/api/pos/shifts', pos)).data;
  assert.deepEqual(shifts.map((s) => s.cash_cents), [20000, 0], 'sales stay with the shift that took the order');
  assert.deepEqual(shifts.map((s) => s.collected.cash_cents), [10000, 10000], 'the drawer follows the payment');
  await request(`/api/orders/${quick.id}/void`, pos, { reason: 'Refund' });
  ({ shifts } = (await request('/api/pos/shifts', pos)).data);
  assert.deepEqual(shifts.map((s) => s.collected.cash_cents), [10000, 0], 'a refund leaves the drawer of the shift that gave it back');
  assert.match(sql("SELECT message FROM activity_log WHERE action = 'shift.ended'")[0].message, /money taken during the shift/);
}));

test('a year of sales opens in one report, with each party’s guests counted once', () => fixture(async ({ request, owner, pos, dish, order, sql, dir }) => {
  const fish = await dish('Long report'), seatedAt = new Date().toISOString();
  for (let i = 0; i < 3; i++) await order(pos, [{ menuItemId: fish.id, qty: 1 }], at(4, seatedAt, 5));
  await order(pos, [{ menuItemId: fish.id, qty: 1 }], at(5, seatedAt, 2));
  sql("UPDATE orders SET status = 'paid'");
  const day = new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10), before = new Date(Date.parse(day) - 200 * 86400000).toISOString().slice(0, 10);
  assert.equal((await request(`/api/admin/sales-report?from=${day}&to=${day}`, owner)).data.summary.guests, 7);
  const db = new DatabaseSync(path.join(dir, 'rairock.db')); db.exec('PRAGMA busy_timeout = 5000; BEGIN');
  const add = db.prepare("INSERT INTO orders(client_id,station,receipt_no,created_at,payment_method,subtotal_cents,tax_cents,total_cents,kitchen_status,status) VALUES(?, 'cashier', ?, ?, 'cash', 10000, 0, 10000, 'none', 'paid')");
  const line = db.prepare('INSERT INTO order_items(order_id,menu_item_id,name,unit_price_cents,qty,sends_to_kitchen) VALUES(?, ?, ?, 10000, 1, 1)');
  for (let i = 0; i < 34000; i++) line.run(Number(add.run(`bulk-${i}`, 50000 + i, new Date(Date.now() - (i % 180) * 86400000).toISOString()).lastInsertRowid), fish.id, 'Long report');
  db.exec('COMMIT'); db.close();
  const started = Date.now(), report = await request(`/api/admin/sales-report?from=${before}&to=${day}`, owner);
  assert.equal(report.status, 200); assert.equal(report.data.summary.orders, 34004);
  assert(Date.now() - started < 6000, `${Date.now() - started} ms`);
}));

test('wrong staff codes lock the tablet they were typed on, not the whole restaurant', () => fixture(async ({ request, login, raw, owner, pos, dish }) => {
  const fish = await dish('Locked out');
  await request('/api/admin/staff', owner, { name: 'Ana', roles: ['pos'], code: '4455' });
  const other = await login('pos'), sell = (cookie, code, id) => raw('/api/orders', { cookie, headers: { 'X-Staff-Code': code }, body: { clientId: id, deferredPayment: true, items: [{ menuItemId: fish.id, qty: 1 }] } });
  for (let i = 0; i < 8; i++) assert.equal((await sell(pos, '9999', `w${i}`)).status, 403);
  assert.match((await sell(pos, '4455', 'locked')).data.error, /Too many wrong codes/);
  assert.equal((await sell(other, '4455', 'fine')).status, 201);
}));

test('staff codes are asked for whichever login a route finds on the device', () => fixture(async ({ request, raw, owner, pos, waiter, dish, order }) => {
  const fish = await dish('Two logins'); await order(pos, [{ menuItemId: fish.id, qty: 1 }], at(6));
  await request('/api/admin/staff', owner, { name: 'Wes', roles: ['waiter'], code: '4466' });
  const role = (c, r) => c.replace('session_rairock=', `session_rairock_${r}=`);
  const both = `${pos}; ${role(waiter, 'waiter')}`; // no X-Rairock-Screen header
  const ask = await raw('/api/tables/6/request-bill', { cookie: both, body: { paymentMethod: 'cash' } });
  assert.equal(ask.status, 403); assert.equal(ask.data.needsCode, true);
  assert.equal((await raw('/api/tables/6/request-bill', { cookie: both, body: { paymentMethod: 'cash' }, headers: { 'X-Staff-Code': '4466' } })).status, 200);
}));

test('admin accounts can’t change other pages’ things or hand out more than they have', () => fixture(async ({ request, raw, owner, pos, dish, order }) => {
  const fish = await dish('Managed'), sale = (await order(pos, [{ menuItemId: fish.id, qty: 1 }])).data;
  const enter = async (name, body) => { const made = await request('/api/admin/accounts', owner, { name, password: `${name}-long-password`, ...body }); assert.equal(made.status, 201); return (await raw('/api/login', { body: { role: 'admin', secret: `${name}-long-password` } })).cookies.at(-1).split(';')[0]; };
  const look = await enter('Look', { role: 'manager', pages: ['overview'] }), sell = await enter('Sell', { role: 'manager', pages: ['sales'], powers: ['admins'] }), view = await enter('View', { role: 'viewer', powers: ['admins'] }), serve = await enter('Serve', { role: 'manager', pages: ['service'] });
  const change = (cookie, url, body, method) => raw(url, { cookie, body, method }).then((r) => r.status);
  assert.equal(await change(look, '/api/admin/day'), 200);
  assert.equal(await change(look, '/api/admin/tables', { name: 'T99', seats: 4 }), 403);
  assert.equal(await change(look, '/api/tables/1/request-bill', {}), 403);
  assert.equal(await change(sell, '/api/pos/shifts/end', {}), 403);
  assert.equal(await change(sell, `/api/menu/${fish.id}/availability`, { available: false }), 403);
  assert.equal(await change(sell, `/api/orders/${sale.id}/void`, { reason: 'Wrong', expectedVersion: sale.version, operationId: 'void-by-manager' }), 200);
  assert.equal(await change(serve, '/api/admin/tables', { name: 'T99', seats: 4 }), 201);
  const give = (cookie, name, role, pages) => change(cookie, '/api/admin/accounts', { name, role, pages, password: `${name}-long-password` });
  assert.equal(await give(view, 'Extra1', 'manager', ['staff']), 403); assert.equal(await give(view, 'Extra2', 'viewer'), 201);
  assert.equal(await give(sell, 'Extra3', 'viewer'), 403); assert.equal(await give(sell, 'Extra4', 'manager', ['sales', 'staff']), 403); assert.equal(await give(sell, 'Extra5', 'manager', ['sales']), 201);
}));

test('cooked food never goes back on the shelf after an edit; what wasn’t cooked does', () => fixture(async ({ request, owner, pos, kitchen, inventory, dish, order }) => {
  const fish = await dish('Cooked then changed');
  const stock = (await request('/api/inventory/items', inventory, { name: 'Bangus', unit: 'pcs', quantity: 10 }));
  const item = stock.status === 201 ? stock.data : (await request('/api/admin/inventory', owner)).data.items.find((i) => i.name === 'Bangus') ?? (await request('/api/inventory/items', owner, { name: 'Bangus', unit: 'pcs', quantity: 10 })).data;
  await request(`/api/admin/recipes/${fish.id}`, owner, { ingredients: [{ inventoryItemId: item.id, qty: 1 }] }, 'PUT');
  const left = async () => (await request('/api/inventory', owner)).data.find((i) => i.id === item.id).quantity;
  const sale = (await order(pos, [{ menuItemId: fish.id, qty: 2 }])).data;
  await request(`/api/orders/${sale.id}/items/${sale.items[0].id}/kitchen`, kitchen, { state: 'ready' }, 'PATCH');
  await request(`/api/orders/${sale.id}`, pos, { items: [{ id: sale.items[0].id, menuItemId: fish.id, qty: 3 }] }, 'PATCH');
  assert.equal(await left(), 7);
  await request(`/api/orders/${sale.id}/void`, pos, { reason: 'Left' });
  assert.equal(await left(), 8, 'the two cooked are gone, the third was never started');
}));

test('a delivery goes in even when sales took the balance below zero', () => fixture(async ({ request, owner, pos, dish, order }) => {
  const fish = await dish('Oversold'), item = (await request('/api/inventory/items', owner, { name: 'Tuna loin', unit: 'pcs', quantity: 1 })).data;
  await request(`/api/admin/recipes/${fish.id}`, owner, { ingredients: [{ inventoryItemId: item.id, qty: 1 }] }, 'PUT');
  await order(pos, [{ menuItemId: fish.id, qty: 6 }]);
  const got = await request(`/api/inventory/${item.id}/stock`, owner, { kind: 'received', amount: 3 });
  assert.equal(got.status, 200, JSON.stringify(got.data)); assert.equal(got.data.quantity, -2);
  assert.equal((await request(`/api/inventory/${item.id}/stock`, owner, { kind: 'waste', amount: 1 })).status, 409);
}));

test('a dish that takes stock by the kilo can’t become fixed-price until its stock link changes', () => fixture(async ({ request, raw, owner, dish }) => {
  const fish = await dish('By the kilo', 0, { pricingMode: 'weight' }), item = (await request('/api/inventory/items', owner, { name: 'Whole fish', unit: 'kg', quantity: 5 })).data;
  assert.equal((await request(`/api/admin/recipes/${fish.id}`, owner, { ingredients: [{ inventoryItemId: item.id, qty: 1, basis: 'kg' }] }, 'PUT')).status, 200);
  const row = (await request('/api/admin/menu', owner)).data.find((i) => i.id === fish.id);
  const fixed = await raw(`/api/admin/menu/${fish.id}`, { cookie: owner, method: 'PATCH', body: { expectedVersion: row.version, name: row.name, category: row.category, priceCents: 20000, pricingMode: 'fixed', sendsToKitchen: true } });
  assert.equal(fixed.status, 409); assert.match(fixed.data.error, /by the kilo/);
}));

test('joined tables keep to themselves when a party moves, and a bill request shows wherever it’s asked', () => fixture(async ({ request, pos, waiter, dish, order }) => {
  const fish = await dish('Joined'), items = [{ menuItemId: fish.id, qty: 1 }];
  await order(pos, items, at(1)); await order(pos, items, at(2));
  await request('/api/tables/1/join', pos, { tableIds: [2] });
  await request('/api/tables/1/move', pos, { toTableId: 5 }); await request('/api/tables/5/join', pos, { tableIds: [2] });
  await order(pos, items, at(1)); await order(pos, items, at(3));
  await request('/api/tables/1/join', pos, { tableIds: [3] });
  const group = async (id) => (await request('/api/tables', pos)).data.find((t) => t.id === id).group.tables.map((t) => t.id).sort();
  assert.deepEqual(await group(1), [1, 3]); assert.deepEqual(await group(5), [2, 5]);
  await request('/api/tables/1/join', pos, { tableIds: [8] }); // an empty table for guests still coming
  assert.equal((await request('/api/tables/8/request-bill', waiter, { paymentMethod: 'qr' })).status, 200);
  assert.equal((await request('/api/tables', pos)).data.filter((t) => t.bill_request).length, 1);
}));

test('food taken off an order altogether is called off in the kitchen', () => fixture(async ({ request, pos, waiter, kitchen, dish, order }) => {
  const fish = await dish('Called off'), beer = await dish('Beer of the house', 9000, { sendsToKitchen: false, prepStation: 'none' });
  const sale = (await order(pos, [{ menuItemId: fish.id, qty: 1 }, { menuItemId: beer.id, qty: 1 }])).data, line = (id) => sale.items.find((i) => i.menu_item_id === id);
  await request(`/api/orders/${sale.id}`, pos, { items: [{ id: line(beer.id).id, menuItemId: beer.id, qty: 1 }] }, 'PATCH');
  const gone = (await request('/api/kitchen/cancelled', kitchen)).data;
  assert.equal(gone.length, 1); assert.deepEqual(JSON.parse(gone[0].kitchen_removed_json).map((i) => i.name), ['Called off']);
  await request(`/api/orders/${sale.id}`, pos, { items: [{ id: line(beer.id).id, menuItemId: beer.id, qty: 1 }, { menuItemId: fish.id, qty: 1 }] }, 'PATCH');
  assert.equal((await request('/api/kitchen/cancelled', kitchen)).data.length, 0, 'ordered again');
  assert.equal((await request(`/api/orders/${sale.id}`, waiter)).status, 200, 'a waiter may open an order');
}));

test('after a reset, new orders never pick up what belonged to old ones', () => fixture(async ({ request, owner, pos, dish, order, sql }) => {
  const fish = await dish('Reset dish'), item = (await request('/api/inventory/items', owner, { name: 'Lapu', unit: 'g', quantity: 5000 })).data;
  sql("INSERT INTO stock_pieces(inventory_item_id, grams, status, added_at, order_id, line_id) VALUES(?, 700, 'sold', '2026-12-01T00:00:00Z', 1, 1)", item.id);
  await order(pos, [{ menuItemId: fish.id, qty: 1 }]);
  assert.equal((await request('/api/admin/reset-statistics', owner, { password: 'test-password' })).status, 200);
  assert.equal(sql('SELECT COUNT(*) AS n FROM stock_pieces WHERE order_id IS NOT NULL')[0].n, 0);
  assert.equal(sql("SELECT COUNT(*) AS n FROM inventory_operations WHERE id LIKE 'order:%'")[0].n, 0);
  const next = (await order(pos, [{ menuItemId: fish.id, qty: 1 }])).data;
  await request(`/api/orders/${next.id}/void`, pos, { reason: 'Test' });
  assert.equal(sql('SELECT status FROM stock_pieces')[0].status, 'sold');
}));

test('a print job the laptop never took is given up by itself, so the till hears about it', async () => {
  const db = new DatabaseSync(':memory:'), app = express(); app.use(express.json());
  const queue = registerCloudPrinting(app, db, 'test-only-printer-secret-'.repeat(3)), server = app.listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  try {
    await fetch(`http://127.0.0.1:${server.address().port}/api/print-bridge/next`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${'test-only-printer-secret-'.repeat(3)}` }, body: '{}' });
    const id = queue.enqueue(Buffer.from('x')); db.prepare('UPDATE print_jobs SET created_at = created_at - 130000 WHERE id = ?').run(id);
    for (let i = 0; i < 80 && queue.status(id).status === 'queued'; i++) await new Promise((r) => setTimeout(r, 100));
    assert.equal(queue.status(id).status, 'expired');
  } finally { await new Promise((r) => server.close(r)); db.close(); }
});

test('a screen can tell that a newer build is ready', () => {
  assert.equal(clientBuildOf('<script type="module" crossorigin src="/assets/index-Ab_1-x.js"></script>'), 'index-Ab_1-x.js');
  assert.equal(clientBuildOf('<script type="module" src="/src/main.tsx"></script>'), null);
});

test('cancelling a table’s last order frees the table, its bill request and its joined tables', () => fixture(async ({ request, pos, waiter, dish, order }) => {
  const fish = await dish('Called off'), tables = async () => (await request('/api/tables', pos)).data, one = (rows, id) => rows.find((t) => t.id === id);
  const first = (await order(waiter, [{ menuItemId: fish.id, qty: 1 }], at(7))).data, second = (await order(waiter, [{ menuItemId: fish.id, qty: 1 }], at(8))).data;
  assert.equal((await request('/api/tables/7/join', pos, { tableIds: [8] })).status, 200);
  assert.equal((await request('/api/tables/7/request-bill', waiter, { paymentMethod: 'card' })).status, 200);
  assert.equal((await request(`/api/orders/${first.id}/void`, pos, { reason: 'Changed their mind' })).status, 200);
  let rows = await tables();
  assert(one(rows, 8).group, 'still joined while the other table has an order');
  assert.equal(one(rows, 8).bill_request?.method, 'card', 'the bill request follows the order that is left');
  assert.equal((await request(`/api/orders/${second.id}/void`, pos, { reason: 'Changed their mind' })).status, 200);
  rows = await tables();
  assert.equal(one(rows, 7).group, null); assert.equal(one(rows, 8).group, null); assert.equal(one(rows, 8).party, null);
  await order(waiter, [{ menuItemId: fish.id, qty: 1 }], at(8));
  assert.equal(one(await tables(), 8).bill_request, null, 'the next guests start without the old bill request');
}));

test('what the owner doesn’t let someone do holds when they sign in as themselves, also with no codes in use', () => fixture(async ({ request, raw, owner, dish, sql }) => {
  const fish = await dish('Limited');
  const ana = (await request('/api/admin/staff', owner, { name: 'Ana', role: 'pos', code: '4455' })).data;
  assert.equal((await raw(`/api/admin/staff/${ana.id}`, { cookie: owner, method: 'PATCH', body: { limits: ['pay'] } })).status, 200);
  const cookie = (await raw('/api/login', { body: { role: 'pos', secret: '4455' } })).cookies.at(-1).split(';')[0];
  sql('UPDATE staff SET code_hash = NULL'); // like someone who signs in with a fingerprint and has no code
  const sale = { items: [{ menuItemId: fish.id, qty: 1 }] };
  const refused = await raw('/api/orders', { cookie, body: { ...sale, clientId: 'own-1', cashTenderedCents: 10000 } });
  assert.equal(refused.status, 403); assert.match(refused.data.error, /Ana isn’t allowed to take payment/); assert(!refused.data.needsCode);
  assert.equal((await raw('/api/orders', { cookie, body: { ...sale, clientId: 'own-2', deferredPayment: true } })).status, 201, 'taking an order is still allowed');
}));

test('an order that was held up never lands on other guests, wherever its own guests went', () => fixture(async ({ request, raw, pos, waiter, dish, order, pay }) => {
  const fish = await dish('Held up'), items = [{ menuItemId: fish.id, qty: 1 }], seatedAt = new Date(Date.now() - 600_000).toISOString();
  await order(waiter, items, at(10, seatedAt));
  assert.equal((await request('/api/tables/10/move', pos, { toTableId: 11 })).status, 200);
  const moved = await order(waiter, items, at(10, seatedAt));
  assert.equal(moved.status, 409); assert.match(moved.data.error, /have moved to Table 11/);
  assert.equal((await order(waiter, items, at(11, seatedAt))).status, 201, 'on their new table it goes on their bill');
  // A first order that never arrived: other orders were taken for those guests, they paid and left, and now it comes.
  const late = { createdAt: new Date(Date.now() - 300_000).toISOString() };
  await order(waiter, items, at(12)); assert.equal((await pay(12)).status, 200);
  await order(waiter, items, at(12));
  const stale = await order(waiter, items, { ...at(12, new Date(Date.now() - 500_000).toISOString()), ...late });
  assert.equal(stale.status, 409); assert.match(stale.data.error, /already left/);
  // A tablet whose clock is ten minutes slow still seats guests at a table that was just freed.
  await order(waiter, items, at(13)); assert.equal((await pay(13)).status, 200);
  const slow = Date.now() - 600_000, made = new Date(slow).toISOString();
  assert.equal((await raw('/api/orders', { cookie: waiter, headers: { 'X-Client-Time': String(slow) }, body: { clientId: 'slow-clock', deferredPayment: true, items, createdAt: made, ...at(13, made) } })).status, 201);
}));

test('a held-up order is refused as well when the first guests’ order was called off, their table was joined, or another tablet’s order moved', () => fixture(async ({ request, pos, waiter, dish, order, pay }) => {
  const fish = await dish('Held up again'), items = [{ menuItemId: fish.id, qty: 1 }], ago = (minutes) => new Date(Date.now() - minutes * 60_000).toISOString();
  const late = (table) => order(waiter, items, { ...at(table, ago(20)), createdAt: ago(10) });
  const refused = async (table) => { const r = await late(table); assert.equal(r.status, 409, `table ${table}`); assert.match(r.data.error, /already left/); };
  const called = (await order(waiter, items, at(1))).data;
  assert.equal((await request(`/api/orders/${called.id}/void`, pos, { reason: 'Left' })).status, 200);
  await order(waiter, items, at(1)); await refused(1);
  await order(waiter, items, at(2)); assert.equal((await request('/api/tables/2/join', pos, { tableIds: [3] })).status, 200);
  assert.equal((await pay(2)).status, 200); await refused(3);
  await order(pos, items, at(4)); assert.equal((await request('/api/tables/4/move', pos, { toTableId: 5 })).status, 200); await refused(4);
  assert.equal((await order(waiter, items, at(4))).status, 201, 'an order for the guests who sat down since goes through');
  assert.equal((await order(waiter, items, { ...at(5, ago(20)), createdAt: ago(10) })).status, 201, 'nobody left Table 5');
}));

test('a tablet whose clock is hours or days off still sells, and its orders and payments get the right time', () => fixture(async ({ request, raw, pos, waiter, dish, sql }) => {
  const fish = await dish('Wrong clock'), items = [{ menuItemId: fish.id, qty: 1 }], near = (value, expected = Date.now()) => assert(Math.abs(Date.parse(value) - expected) < 90_000, `${value} is not near ${new Date(expected).toISOString()}`);
  let n = 0;
  for (const [table, off] of [[1, 3 * 3_600_000], [2, -3 * 86_400_000], [3, 400 * 86_400_000], [4, 90_000]]) {
    const then = () => new Date(Date.now() + off).toISOString(), headers = () => ({ 'X-Client-Time': String(Date.now() + off) }), seatedAt = then();
    const send = (extra = {}) => raw('/api/orders', { cookie: waiter, headers: headers(), body: { clientId: `off-${++n}`, deferredPayment: true, items, createdAt: then(), table: { tableId: table, guests: 2, seatedAt }, ...extra } });
    const first = await send(), second = await send(), third = await send({ table: { tableId: table, guests: 2, seatedAt: first.data.seated_at } });
    assert.deepEqual([first.status, second.status, third.status], [201, 201, 201], JSON.stringify(first.data));
    near(first.data.created_at); near(first.data.seated_at);
    assert.equal(second.data.seated_at, first.data.seated_at); assert.equal(third.data.seated_at, first.data.seated_at);
    const bill = (await request(`/api/tables/${table}/bill`, pos)).data; assert.equal(bill.orders.length, 3);
    sql('UPDATE orders SET ordered_at = ?, created_at = ? WHERE table_id = ?', new Date(Date.now() - 7_200_000).toISOString(), new Date(Date.now() - 7_200_000).toISOString(), table);
    const again = (await request(`/api/tables/${table}/bill`, pos)).data;
    const paid = await raw(`/api/tables/${table}/pay-bill`, { cookie: pos, headers: headers(), body: { clientId: `off-pay-${table}`, expectedBill: again.revision, expectedTotalCents: 30000, cashTenderedCents: 30000, paidAt: new Date(Date.now() + off - 3_600_000).toISOString() } });
    assert.equal(paid.status, 200, JSON.stringify(paid.data)); near(paid.data.receipts[0].created_at, Date.now() - 3_600_000);
  }
}));

test('the till’s day and its shift go on past midnight, until 5 in the morning', () => fixture(async ({ request, owner, pos, dish, sql }) => {
  const fish = await dish('Past twelve'), sell = async (id) => (await request('/api/orders', pos, { clientId: id, items: [{ menuItemId: fish.id, qty: 1 }], cashTenderedCents: 10000 })).data;
  const day = new Date(Date.now() + 3 * 3_600_000).toISOString().slice(0, 10), start = Date.parse(`${day}T05:00:00+08:00`);
  const early = await sell('early'), before = await sell('before'), set = (o, ms) => sql('UPDATE orders SET created_at = ?, ordered_at = NULL WHERE id = ?', new Date(ms).toISOString(), o.id);
  set(early, start + 1000); set(before, start - 1000);
  const today = (await request('/api/pos/today', pos)).data;
  assert.equal(today.date, day); assert.equal(today.isToday, true); assert.deepEqual(today.orders.map((o) => o.id), [early.id]);
  for (const report of [(await request('/api/pos/shifts', pos)).data, (await request('/api/admin/shift-reports', owner)).data]) { assert.equal(report.shifts.length, 1); assert.deepEqual(report.shifts[0].orders.map((o) => o.id), [early.id]); assert.equal(report.shifts[0].collected.cash_cents, 10000); }
  const calendar = new Date(Date.now() + 8 * 3_600_000).toISOString().slice(0, 10);
  assert.deepEqual((await request(`/api/pos/orders?date=${calendar}`, pos)).data.orders.map((o) => o.id), [early.id]);
  assert.equal((await request(`/api/orders/${before.id}/void`, pos, { reason: 'Refund' })).status, 403, 'yesterday’s');
  assert.equal((await request(`/api/orders/${early.id}/void`, pos, { reason: 'Refund' })).status, 200);
}));

test('only an owner sets staff codes with an admin account, and a sales manager can edit orders with weighed pieces', () => fixture(async ({ request, raw, owner, dish, sql }) => {
  const fish = await dish('Weighed', 0, { pricingMode: 'weight' });
  await request('/api/admin/accounts', owner, { name: 'Mara', role: 'manager', pages: ['sales'], powers: ['admins'], password: 'Mara-long-password' });
  const juan = (await request('/api/admin/staff', owner, { name: 'Juan', role: 'pos', code: '4321' })).data, hash = () => sql('SELECT code_hash FROM staff WHERE id = ?', juan.id)[0].code_hash, was = hash();
  const signIn = async (secret) => (await raw('/api/login', { body: { role: 'admin', secret } })).cookies.at(-1).split(';')[0];
  const mara = await signIn('Mara-long-password'), account = (body) => ({ role: 'manager', pages: ['sales'], password: 'Juan-long-password', ...body });
  assert.equal((await request('/api/admin/accounts', mara, account({ staffId: juan.id, code: '9999' }))).status, 403); assert.equal(hash(), was);
  assert.equal((await request('/api/admin/accounts', mara, account({ staffId: juan.id }))).status, 201); assert.equal(hash(), was);
  assert.equal((await request(`/api/menu-pieces/${fish.id}`, mara)).status, 200);
}));

test('an owner can look up a staff code, nobody else can, and each look-up is recorded', () => fixture(async ({ request, raw, owner, pos, sql }) => {
  const ana = (await request('/api/admin/staff', owner, { name: 'Ana', role: 'pos', code: '482915' })).data, url = (id) => `/api/admin/staff/${id}/staff-code/show`;
  const show = (cookie, id = ana.id) => raw(url(id), { cookie, method: 'POST' });
  const admin = async (name, role, extra = {}) => { const made = (await request('/api/admin/accounts', owner, { name, role, password: `${name}-long-password`, ...extra })).data; return { id: made.id, cookie: (await raw('/api/login', { body: { role: 'admin', secret: `${name}-long-password` } })).cookies.at(-1).split(';')[0] }; };
  const olga = await admin('Olga', 'owner', { code: '7351' }), mara = await admin('Mara', 'manager', { pages: ['staff'] }), vic = await admin('Vic', 'viewer');
  assert.equal((await show(owner)).data.code, '482915'); assert.equal((await show(olga.cookie)).data.code, '482915'); assert.equal((await show(owner, olga.id)).data.code, '7351');
  for (const cookie of [mara.cookie, vic.cookie, pos]) { const r = await show(cookie); assert.equal(r.status, 403); assert.equal(r.data.code, undefined); }
  assert.equal((await show(olga.cookie, olga.id)).status, 403, 'an admin account’s code is for the main owner'); assert.equal((await show('')).status, 401);
  // Never in a list, nor readable in the database.
  for (const list of ['/api/admin/security', '/api/admin/accounts', '/api/admin/pin-log', '/api/admin/activity']) assert(!JSON.stringify((await request(list, owner)).data).includes('482915'), list);
  assert(!JSON.stringify(sql('SELECT * FROM staff')).includes('482915'));
  assert.equal(sql("SELECT COUNT(*) AS n FROM activity_log WHERE message LIKE 'Looked up Ana%'")[0].n, 2);
  const seen = (await request('/api/admin/security', mara.cookie)).data.staff.find((s) => s.name === 'Ana'); assert.equal(seen.code_open, false); assert.equal(seen.code_sealed, undefined);
  // A code from before this, kept only as a hash: known again once it is used.
  sql('UPDATE staff SET code_sealed = NULL WHERE id = ?', ana.id); assert.deepEqual((await show(owner)).data, { code: null });
  assert.equal((await raw('/api/login', { body: { role: 'pos', secret: '482915' } })).status, 200); assert.equal((await show(owner)).data.code, '482915');
  // One person's locked code can't be passed off as another's.
  sql('UPDATE staff SET code_sealed = (SELECT code_sealed FROM staff WHERE id = ?) WHERE id = ?', olga.id, ana.id); assert.equal((await show(owner)).data.code, null);
  // A changed code shows the new one; a cleared code shows nothing.
  await request(`/api/admin/staff/${ana.id}/staff-code`, owner, { code: '9021' }); assert.equal((await show(owner)).data.code, '9021');
  await request(`/api/admin/staff/${ana.id}/staff-code`, owner, { code: '' }); assert.equal((await show(owner)).status, 404); assert.equal(sql('SELECT code_sealed FROM staff WHERE id = ?', ana.id)[0].code_sealed, null);
}));

test('of a cancelled order, each dish the kitchen hadn’t started goes back into stock', () => fixture(async ({ request, owner, pos, kitchen, dish, order }) => {
  const made = [];
  for (const name of ['Bangus', 'Pusit']) {
    const menu = await dish(`${name} plate`), item = (await request('/api/inventory/items', owner, { name: `${name} test`, unit: 'pcs', quantity: 10 })).data;
    assert(item.id, JSON.stringify(item)); assert.equal((await request(`/api/admin/recipes/${menu.id}`, owner, { ingredients: [{ inventoryItemId: item.id, qty: 1 }] }, 'PUT')).status, 200); made.push({ menu, item });
  }
  const left = async () => { const all = (await request('/api/inventory', owner)).data; return made.map((m) => all.find((i) => i.id === m.item.id).quantity); };
  const sale = (await order(pos, made.map((m) => ({ menuItemId: m.menu.id, qty: 2 })))).data;
  await request(`/api/orders/${sale.id}/items/${sale.items[0].id}/kitchen`, kitchen, { state: 'cooking' }, 'PATCH');
  assert.deepEqual(await left(), [8, 8]);
  assert.equal((await request(`/api/orders/${sale.id}/void`, pos, { reason: 'Left' })).status, 200);
  assert.deepEqual(await left(), [8, 10], 'the one on the fire is used up');
}));

test('a receipt changed after the handover is collected in the new shift, and the old shift keeps its figures', () => fixture(async ({ request, pos, dish, sql }) => {
  const fish = await dish('Handover'), shifts = async () => (await request('/api/pos/shifts', pos)).data.shifts.map((s) => s.collected.cash_cents);
  const sale = (await request('/api/orders', pos, { clientId: 'edit-shift', items: [{ menuItemId: fish.id, qty: 2 }], cashTenderedCents: 20000 })).data;
  assert.equal((await request('/api/pos/shifts/end', pos, {})).status, 201);
  const more = await request(`/api/orders/${sale.id}`, pos, { items: [{ id: sale.items[0].id, menuItemId: fish.id, qty: 5 }] }, 'PATCH');
  assert.equal(more.data.differenceCents, 30000);
  assert.deepEqual(await shifts(), [20000, 30000]);
  await request(`/api/orders/${sale.id}`, pos, { items: [{ id: sale.items[0].id, menuItemId: fish.id, qty: 1 }] }, 'PATCH');
  assert.deepEqual(await shifts(), [20000, -10000]);
  assert.equal((await request(`/api/orders/${sale.id}/void`, pos, { reason: 'Refund' })).status, 200);
  assert.deepEqual(await shifts(), [20000, -20000], 'all of it given back');
  assert.equal(sql('SELECT COUNT(*) AS n FROM paid_edits')[0].n, 2);
}));

test('wrong PINs lock the tablet they were typed on, never the restaurant’s other tablets', () => fixture(async ({ raw }) => {
  const known = async () => (await raw('/api/login', { body: { role: 'pos', secret: '5678' } })).cookies.map((c) => c.split(';')[0]).join('; ');
  const mine = await known(), other = await known(), guess = (cookie, secret = '0000') => raw('/api/login', { cookie, body: { role: 'pos', secret } });
  for (let i = 0; i < 5; i++) assert.equal((await guess(mine)).status, 401);
  assert.equal((await guess(mine, '5678')).status, 429);
  assert.equal((await guess(other, '5678')).status, 200, 'another tablet at the same address');
  for (let i = 0; i < 5; i++) assert.equal((await guess('')).status, 401);
  assert.equal((await guess('', '5678')).status, 429, 'a device nobody signed in on');
  assert.equal((await guess('rairock_device=0123456789abcdef.made-up', '5678')).status, 429, 'an invented mark counts for nothing');
  assert.equal((await guess(other, '5678')).status, 200);
}));

test('a manager can’t remove an owner’s fingerprint sign-in', () => fixture(async ({ request, raw, owner, sql }) => {
  const make = async (name, role, extra = {}) => (await request('/api/admin/accounts', owner, { name, role, password: `${name}-long-password`, ...extra })).data;
  const boss = await make('Boss', 'owner'), manager = await make('Mara', 'manager', { pages: ['staff'] });
  assert(manager.id);
  sql("INSERT INTO passkeys(id, role, staff_id, public_key, counter, created_at) VALUES('boss-key', 'admin', ?, 'AA', 0, ?)", boss.id, new Date().toISOString());
  const mara = (await raw('/api/login', { body: { role: 'admin', secret: 'Mara-long-password' } })).cookies.at(-1).split(';')[0];
  assert.equal((await raw('/api/admin/passkeys/boss-key', { cookie: mara, method: 'DELETE' })).status, 403);
  assert.equal((await raw('/api/admin/passkeys/boss-key', { cookie: owner, method: 'DELETE' })).status, 200);
}));

test('an unpaid order that was cancelled reads as never paid in the activity history', () => fixture(async ({ request, owner, pos, dish, order }) => {
  const made = (await order(pos, [{ menuItemId: (await dish('Never paid')).id, qty: 1 }], at(3))).data;
  await request(`/api/orders/${made.id}/void`, pos, { reason: 'Left' });
  const line = (await request('/api/admin/activity?days=1', owner)).data.entries.find((e) => e.action === 'order');
  assert.match(line.what, /CANCELLED, never paid/); assert.doesNotMatch(line.what, /paid by/);
}));

test('the stock sheet stays quick with years of history, and its figures add up', () => fixture(async ({ request, owner, inventory, dir }) => {
  for (const name of ['Squid', 'Rice', 'Oil']) assert.equal((await request('/api/inventory/items', owner, { name, unit: 'kg', category: 'Other', quantity: 0, threshold: 0, kind: 'ingredient', byPiece: false, operationId: `new-item-${name}` })).status, 201);
  const items = (await request('/api/inventory/sheet?days=7', inventory)).data.items; assert.equal(items.length, 3);
  const day = (n) => new Date(Date.now() + 8 * 3_600_000 - n * 86_400_000).toISOString().slice(0, 10), db = new DatabaseSync(path.join(dir, 'rairock.db'));
  const add = db.prepare("INSERT INTO inventory_log(item_id,at,actor,kind,change,quantity_after) VALUES(?,?,'inventory',?,?,0)");
  db.exec('PRAGMA busy_timeout = 5000; BEGIN');
  for (let i = 0; i < 120_000; i++) add.run(items[i % 3].id, new Date(Date.now() - (10 + i % 700) * 86_400_000).toISOString(), 'sale', -0.1);
  // The last days of the first item, noon in Manila: received 5 then sold 0.3 two days ago; counted up by 1.2 yesterday.
  const noon = (n) => new Date(`${day(n)}T12:00:00+08:00`).toISOString();
  add.run(items[0].id, noon(2), 'received', 5); for (let i = 0; i < 3; i++) add.run(items[0].id, noon(2), 'sale', -0.1); add.run(items[0].id, noon(1), 'count', 1.2);
  db.prepare('UPDATE inventory_items SET quantity = 20 WHERE id = ?').run(items[0].id); db.exec('COMMIT'); db.close();
  // Only the days shown are read, however long the history gets.
  let sheet, took = Infinity;
  for (let i = 0; i < 4; i++) { const started = Date.now(); sheet = (await request(`/api/inventory/sheet?start=${day(3)}&days=4`, inventory)).data; took = Math.min(took, Date.now() - started); }
  assert(took < 35, `took ${took} ms`);
  const days = sheet.items.find((i) => i.id === items[0].id).days;
  assert.deepEqual(days.slice(0, 3).map(({ rs, in: got, out, adjustment }) => [rs, got, out, adjustment]), [[14.1, 0, 0, 0], [18.8, 5, 0.3, 0], [20, 0, 0, 1.2]]);
}));

test('a waiter’s old request, bill request or join never touches the next guests', () => fixture(async ({ request, pos, waiter, dish, order, pay, sql }) => {
  const fish = await dish('Next guests'), items = [{ menuItemId: fish.id, qty: 1 }], tables = async () => new Map((await request('/api/tables', pos)).data.map((t) => [t.id, t]));
  // Asked to move, then they paid and left before the cashier answered.
  await order(waiter, items, at(1)); assert.equal((await request('/api/tables/1/move', waiter, { toTableId: 4 })).status, 202);
  const [asked] = (await request('/api/requests', pos)).data.moves; assert.equal((await pay(1)).status, 200);
  assert.equal((await request('/api/requests', pos)).data.moves.length, 0); await order(waiter, items, at(1));
  assert.equal((await request(`/api/requests/move/${asked.id}/approve`, pos, {})).status, 409); assert((await tables()).get(1).party);
  // One that is answered in time still moves them, and counts as approved.
  await request('/api/tables/1/move', waiter, { toTableId: 5 }); const [now] = (await request('/api/requests', pos)).data.moves;
  assert.equal((await request(`/api/requests/move/${now.id}/approve`, pos, {})).status, 200);
  assert.equal(sql('SELECT status FROM table_moves WHERE id = ?', now.id)[0].status, 'approved'); assert((await tables()).get(5).party);
  // Joined yesterday, paid at the till and never billed out: today's guests are on their own.
  const paid = (table) => request('/api/orders', waiter, { clientId: `left-${table}`, deferredPayment: true, items, ...at(table) });
  await paid(7); await request('/api/tables/7/join', pos, { tableIds: [8] }); await request('/api/tables/7/request-bill', waiter, { paymentMethod: 'card' });
  const before = new Date(Date.now() - 2 * 86_400_000).toISOString();
  sql("UPDATE orders SET status = 'paid', created_at = ?, ordered_at = ?, seated_at = ? WHERE table_id = 7", before, before, before); sql('UPDATE floor_tables SET joined_at = ? WHERE id IN (7, 8)', before);
  assert.equal((await order(waiter, items, at(7))).status, 201);
  const seven = (await tables()).get(7); assert.equal(seven.group, null); assert.equal(seven.bill_request, null);
  // Free tables joined today, for guests on their way, stay joined when they order.
  await request('/api/tables/10/join', pos, { tableIds: [11] }); await order(waiter, items, at(10));
  assert.deepEqual((await tables()).get(10).group.tables.map((t) => t.id), [10, 11]);
}));

test('guests whose first order was called off can order again at the same table', () => fixture(async ({ raw, request, pos, waiter, dish }) => {
  const fish = await dish('Ordered again'), off = -40 * 60_000, then = () => new Date(Date.now() + off).toISOString(), seatedAt = then();
  const send = (id, extra = {}) => raw('/api/orders', { cookie: waiter, headers: { 'X-Client-Time': String(Date.now() + off) }, body: { clientId: id, deferredPayment: true, items: [{ menuItemId: fish.id, qty: 1 }], createdAt: then(), table: { tableId: 3, guests: 2, seatedAt }, ...extra } });
  const first = (await send('first')).data; assert.equal((await request(`/api/orders/${first.id}/void`, pos, { reason: 'Wrong dish' })).status, 200);
  const second = await send('second'); assert.equal(second.status, 201); assert.equal(second.data.seated_at, first.seated_at);
  const known = await send('third', { table: { tableId: 3, guests: 2, seatedAt: first.seated_at } }); assert.equal(known.status, 201); assert.equal(known.data.seated_at, first.seated_at);
}));

test('no way of writing an address gets around a staff code', () => fixture(async ({ request, raw, owner, pos, dish, order }) => {
  const made = (await order(pos, [{ menuItemId: (await dish('Addresses')).id, qty: 1 }], at(6))).data;
  await request('/api/admin/staff', owner, { name: 'Ana', roles: ['pos'], code: '4455' });
  const body = { reason: 'Test', expectedVersion: made.version, operationId: 'address-test' };
  for (const id of [`${made.id}.0`, `0${made.id}`, `+${made.id}`, `0x${made.id.toString(16)}`, `${made.id}e0`]) {
    const r = await raw(`/api/orders/${id}/void`, { cookie: pos, body: { ...body, operationId: `address-${id}` } }); assert.equal(r.status, 403, id); assert.equal(r.data.needsCode, true, id);
  }
  assert.equal((await raw(`/api/orders/%3${made.id}/void`, { cookie: pos, body })).status, 400);
  assert.equal((await raw('/api/admin/passkeys/%ZZ', { cookie: owner, method: 'DELETE' })).status, 400);
  assert.equal((await request(`/api/orders/${made.id}`, pos)).data.status, 'open');
}));

test('taking payment away from a cashier covers changing and voiding paid receipts', () => fixture(async ({ request, raw, owner, pos, dish, order }) => {
  const items = [{ menuItemId: (await dish('Paid already')).id, qty: 1 }], unpaid = (await order(pos, items, at(6))).data;
  const paid = (await request('/api/orders', pos, { clientId: 'paid', items, cashTenderedCents: 10000 })).data;
  await request('/api/admin/staff', owner, { name: 'Ben', roles: ['pos'], code: '4477', limits: ['pay'] });
  const as = (url, body, method) => raw(url, { cookie: pos, method, headers: { 'X-Staff-Code': '4477' }, body });
  const refused = await as(`/api/orders/${paid.id}/void`, { reason: 'x', expectedVersion: paid.version, operationId: 'void-paid' });
  assert.equal(refused.status, 403); assert.match(refused.data.error, /paid receipt/);
  assert.equal((await as(`/api/orders/${paid.id}`, { items: [{ id: paid.items[0].id, menuItemId: items[0].menuItemId, qty: 2 }], expectedVersion: paid.version, operationId: 'edit-paid' }, 'PATCH')).status, 403);
  assert.equal((await as(`/api/orders/${unpaid.id}/void`, { reason: 'x', expectedVersion: unpaid.version, operationId: 'void-open' })).status, 200);
}));

test('many wrong staff codes at once don’t hold up the other tablets, and still count one by one', () => fixture(async ({ request, raw, owner, waiter, dish }) => {
  await dish('Not held up');
  for (let i = 0; i < 12; i++) assert.equal((await request('/api/admin/staff', owner, { name: `Person ${i}`, roles: ['pos'], code: String(5100 + i) })).status, 201);
  let last = Date.now(), longest = 0, done = false;
  const others = (async () => { while (!done) { await request('/api/tables', waiter); longest = Math.max(longest, Date.now() - last); last = Date.now(); } })();
  const tries = await Promise.all(Array.from({ length: 10 }, (_, i) => raw('/api/login', { body: { role: 'pos', secret: String(9900 + i) } })));
  done = true; await others;
  assert.equal(tries.filter((r) => r.status === 401).length, 5, 'five guesses'); assert.equal(tries.filter((r) => r.status === 429).length, 5, 'then the lock');
  assert(longest < 400, `another tablet waited ${longest} ms`);
  assert.equal((await raw('/api/login', { body: { role: 'kitchen', secret: '8765' } })).status, 200);
}));

test('an owner’s own staff code keeps the sign-in box open on every screen', () => fixture(async ({ request, raw, owner }) => {
  assert.equal((await request('/api/admin/accounts', owner, { name: 'Olive', role: 'owner', password: 'olive-long-password', code: '7788' })).status, 201);
  assert.equal((await raw('/api/admin/sign-in-settings', { cookie: owner, body: { kitchen: false } })).data.kitchen, false);
  assert.equal((await raw('/api/login-options?role=kitchen')).data.pin, true);
  assert.equal((await raw('/api/login', { body: { role: 'kitchen', secret: '7788' } })).status, 200);
}));

test('a sales manager sees the day’s history and tables on their page', () => fixture(async ({ request, raw, owner }) => {
  await request('/api/admin/accounts', owner, { name: 'Sal', role: 'manager', pages: ['sales'], password: 'sal-long-password' });
  const sal = (await raw('/api/login', { body: { role: 'admin', secret: 'sal-long-password' } })).cookies.at(-1).split(';')[0];
  for (const url of ['/api/admin/history?days=30', '/api/admin/tables']) assert.equal((await request(url, sal)).status, 200, url);
  assert.equal((await raw('/api/admin/tables', { cookie: sal, body: { name: 'Extra', seats: 4 } })).status, 403);
}));

test('an order made before the statistics were reset doesn’t seat anyone after it', () => fixture(async ({ request, owner, waiter, dish, order }) => {
  const items = [{ menuItemId: (await dish('Before the reset')).id, qty: 1 }], ago = new Date(Date.now() - 600_000).toISOString();
  await order(waiter, items, at(2)); assert.equal((await request('/api/admin/reset-statistics', owner, { password: 'test-password', confirm: 'RESET' })).status, 200);
  const late = await order(waiter, items, { ...at(2, ago), createdAt: ago }); assert.equal(late.status, 409);
  assert.equal((await order(waiter, items, at(2))).status, 201);
}));

test('a payment for an order that was paid elsewhere says so by name', () => fixture(async ({ request, pos, dish, order }) => {
  const made = (await order(pos, [{ menuItemId: (await dish('Paid elsewhere')).id, qty: 1 }])).data, settle = (clientId) => request('/api/pos/pay-completed', pos, { orderClientId: made.client_id, clientId, paymentMethod: 'cash', cashTenderedCents: 10000, expectedTotalCents: 10000 });
  assert.equal((await settle('till-one')).status, 200); assert.equal((await settle('till-one')).status, 200, 'the same payment asked about again');
  const second = await settle('till-two'); assert.equal(second.status, 409); assert.equal(second.data.code, 'NOT_OPEN');
}));

test('saved answers are kept a month, and the owner hears when there is no daily copy', () => fixture(async ({ request, owner, pos, dish, order, pay, sql, dir }) => {
  await order(pos, [{ menuItemId: (await dish('Old answers')).id, qty: 1 }], at(1)); await pay(1);
  const count = () => [sql('SELECT COUNT(*) AS n FROM inventory_operations')[0].n, sql('SELECT COUNT(*) AS n FROM table_bill_payments')[0].n], db = new DatabaseSync(path.join(dir, 'rairock.db'));
  db.exec('PRAGMA busy_timeout = 5000');
  try {
    const before = count(); assert(before[0] > 0 && before[1] === 1);
    clearOldAnswers(db); assert.deepEqual(count(), before);
    clearOldAnswers(db, Date.now() + 31 * 86_400_000); assert.deepEqual(count(), [0, 0]);
    dailyBackup(db, dir, '2026-12-01', { freeBytes: () => 0 }); assert.match(backupProblem(), /disk is nearly full/);
    assert(dailyBackup(db, dir, '2026-12-01')); assert.equal(backupProblem(), null);
  } finally { db.close(); }
  assert.equal((await request('/api/admin/security', owner)).data.backupProblem, null);
}));

test('a table’s percent discount follows a paid receipt whose food changes', () => fixture(async ({ request, pos, dish, order, pay }) => {
  // 10% off two orders of 100.05: 20.01 in all, so one of them carries its share as a fixed 10.00.
  const fish = await dish('Ten percent off', 10005), items = [{ menuItemId: fish.id, qty: 1 }], discount = { kind: 'percent', value: 1000, label: '', reason: 'Ten off' };
  const made = [(await order(pos, items, at(1))).data, (await order(pos, items, at(1))).data];
  assert.equal((await pay(1, pos, { discount, expectedTotalCents: 18009, cashTenderedCents: 18009 })).status, 200);
  const paid = (await Promise.all(made.map(async (o) => (await request(`/api/orders/${o.id}`, pos)).data))).find((o) => JSON.parse(o.discount_json).table_discount);
  assert.equal(paid.discount_cents, 1000); const line = { id: paid.items[0].id, menuItemId: fish.id };
  const edit = async (lines, extra = {}) => (await request(`/api/orders/${paid.id}`, pos, { items: lines, ...extra }, 'PATCH')).data.order;
  assert.equal((await edit([{ ...line, qty: 1, note: 'No salt' }])).discount_cents, 1000, 'a note changes no money');
  assert.equal((await edit([{ ...line, qty: 3 }], { discount: JSON.parse(paid.discount_json) })).discount_cents, 3002);
}));

test('a request to move a joined table goes when its only order is called off', () => fixture(async ({ request, pos, waiter, dish, order }) => {
  const items = [{ menuItemId: (await dish('Moved no more')).id, qty: 1 }], moves = async () => (await request('/api/requests', pos)).data.moves.length;
  await order(waiter, items, at(7)); const second = (await order(waiter, items, at(8))).data;
  await request('/api/tables/7/join', pos, { tableIds: [8] });
  assert.equal((await request('/api/tables/8/move', waiter, { toTableId: 9 })).status, 202); assert.equal(await moves(), 1);
  assert.equal((await request(`/api/orders/${second.id}/void`, pos, { reason: 'Changed their mind' })).status, 200); assert.equal(await moves(), 0);
}));

test('a long report lets the till’s requests in between', async () => {
  const day = 86_400_000, start = Date.parse('2026-01-01T00:00:00Z'), parts = []; let others = 0;
  const till = setInterval(() => { others++; }, 1);
  for await (const part of inParts(start, start + 25 * day)) parts.push(part);
  clearInterval(till); assert(others > 0);
  assert.deepEqual(parts.map((p) => p.map((d) => d.slice(5, 10))), [['01-01', '01-11'], ['01-11', '01-21'], ['01-21', '01-26']]);
});

test('a dish can’t be given a price the till refuses', () => fixture(async ({ request, owner, pos, dish, order, sql }) => {
  const fish = await dish('Dear fish'), [{ version }] = sql('SELECT version FROM menu_items WHERE id = ?', fish.id);
  const price = (priceCents) => request(`/api/admin/menu/${fish.id}`, owner, { name: 'Dear fish', category: 'Seafood', pricingMode: 'fixed', sendsToKitchen: true, expectedVersion: version, priceCents }, 'PATCH');
  assert.equal((await price(1_200_000)).status, 400); assert.equal((await price(1_000_000)).status, 200);
  assert.equal((await order(pos, [{ menuItemId: fish.id, qty: 1 }])).status, 201);
}));

test('a sales manager can see whether the kitchen is connected', () => fixture(async ({ request, raw, owner }) => {
  await request('/api/admin/accounts', owner, { name: 'Sam', role: 'manager', pages: ['sales'], password: 'sam-long-password' });
  const sam = (await raw('/api/login', { body: { role: 'admin', secret: 'sam-long-password' } })).cookies.at(-1).split(';')[0];
  for (const url of ['/api/admin/screens', '/api/kitchen/printer?station=kitchen']) assert.equal((await request(url, sam)).status, 200, url);
}));

test('a price rise stops at the dearest price the till takes', () => {
  assert.equal(raised(40_000), 44_000); assert.equal(raised(950_000), 1_000_000); assert.equal(raised(1_000_000), 1_000_000);
});

test('an order held up since yesterday never joins today’s guests, even when its party was never billed out', () => fixture(async ({ request, pos, waiter, dish, order, sql }) => {
  const items = [{ menuItemId: (await dish('Late from yesterday')).id, qty: 1 }], before = new Date(Date.now() - 26 * 3_600_000).toISOString();
  const old = (await order(pos, items, { table: { tableId: 2, guests: 2, seatedAt: new Date().toISOString() }, deferredPayment: false, cashTenderedCents: 10000, expectedTotalCents: 10000 })).data; assert.equal(old.status, 'paid');
  sql('UPDATE orders SET created_at = ?, ordered_at = ?, seated_at = ? WHERE id = ?', before, before, before, old.id);
  assert.equal((await order(waiter, items, at(2))).status, 201);
  assert.equal((await order(waiter, items, { ...at(2, before), createdAt: before })).status, 409);
  assert.equal((await request('/api/tables/2/bill', pos)).data.orders.length, 1);
}));

test('a year of performance figures adds up the same as its days', () => fixture(async ({ request, owner, pos, dish, order, sql }) => {
  const a = await dish('Year dish A'), b = await dish('Year dish B', 5000), day = (n) => new Date(Date.now() + 8 * 3_600_000 - n * 86_400_000).toISOString().slice(0, 10);
  for (const n of [0, 5, 17, 40, 300]) {
    const made = (await order(pos, [{ menuItemId: a.id, qty: 1 }, { menuItemId: b.id, qty: 2 }], { deferredPayment: false, cashTenderedCents: 20000, expectedTotalCents: 20000 })).data;
    sql('UPDATE orders SET created_at = ? WHERE id = ?', new Date(Date.parse(made.created_at) - n * 86_400_000).toISOString(), made.id);
  }
  const kpi = (await request(`/api/admin/kpi?from=${day(364)}&to=${day(0)}`, owner)).data;
  assert.equal(kpi.gross_cents, 100_000); assert.equal(kpi.daily.length, 365); assert.equal(kpi.daily.reduce((n, d) => n + d.gross_cents, 0), 100_000);
  assert.deepEqual([0, 5, 17, 40, 300].map((n) => kpi.daily.find((d) => d.date === day(n)).receipts), [1, 1, 1, 1, 1]);
  assert.deepEqual(kpi.topItems.map((i) => [i.name, i.qty, i.revenue_cents]).sort(), [['Year dish A', 5, 50_000], ['Year dish B', 10, 50_000]]);
}));

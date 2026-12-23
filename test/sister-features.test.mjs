import assert from 'node:assert/strict';
import test from 'node:test';
import { launch } from './support/server.mjs';

// The second set of features shared with Café Ambiente: joined tables, moves, takeout tabs, shifts, the till's menu
// editor, price rises, on the house orders, messages and chat, admin accounts, staff access, and stock details.
const PASSWORD = { mia: 'mia-long-password', vic: 'vic-long-password', olga: 'olga-long-password', ivy: 'ivy-long-password' };
async function fixture(run) {
  const app = await launch();
  try {
    const call = async (url, cookie, body, { method, code } = {}) => {
      const response = await fetch(`${app.base}/rairock${url}`, { method: method ?? (body ? 'POST' : 'GET'),
        headers: { cookie, ...(body ? { 'Content-Type': 'application/json' } : {}), ...(code ? { 'X-Staff-Code': code } : {}) },
        body: body ? JSON.stringify(body) : undefined });
      return { status: response.status, data: await response.json(), cookie: response.headers.getSetCookie().map(c => c.split(';')[0]).join('; ') };
    };
    const owner = await app.login('admin'), pos = await app.login('pos'), waiter = await app.login('waiter'), inspector = await app.login('inventory');
    const menu = (await call('/api/menu', pos)).data.items.find(i => i.pricing_mode !== 'weight' && i.price_cents > 0), items = [{ menuItemId: menu.id, qty: 1 }];
    // A signed-in admin account.
    const account = async (key, name, body) => {
      const made = await call('/api/admin/accounts', owner, { name, password: PASSWORD[key], ...body });
      assert.equal(made.status, 201, JSON.stringify(made.data));
      const login = await call('/api/login', '', { role: 'admin', secret: PASSWORD[key] });
      assert.equal(login.status, 200, JSON.stringify(login.data));
      return { id: made.data.id, cookie: login.cookie };
    };
    const order = async (clientId, tableId, cookie = pos) => {
      const r = await call('/api/orders', cookie, { clientId, deferredPayment: true, table: { tableId, guests: 2, seatedAt: new Date().toISOString() }, items });
      assert.equal(r.status, 201, JSON.stringify(r.data)); return r.data;
    };
    const tables = async () => (await call('/api/tables', pos)).data;
    const pay = async (tableId, clientId) => {
      const bill = (await call(`/api/tables/${tableId}/bill`, pos)).data, total = bill.orders.reduce((n, o) => n + (o.status === 'open' ? o.total_cents : 0), 0);
      return call(`/api/tables/${tableId}/pay-bill`, pos, { clientId, expectedBill: bill.revision, expectedTotalCents: total, cashTenderedCents: total });
    };
    await run({ call, owner, pos, waiter, inspector, menu, items, account, order, tables, pay });
  } finally { await app.close(); }
}
const op = () => crypto.randomUUID();

test('moving a party: the cashier moves at once, a waiter asks first', { timeout: 60000 }, () => fixture(async ({ call, pos, waiter, order, tables }) => {
  const [a, b, c] = (await tables()).map(t => t.id);
  await order('move-1', a);
  assert.equal((await call(`/api/tables/${a}/move`, pos, { toTableId: b })).status, 200);
  assert.ok((await tables()).find(t => t.id === b).party); assert.equal((await tables()).find(t => t.id === a).party, null);
  const asked = await call(`/api/tables/${b}/move`, waiter, { toTableId: c });
  assert.equal(asked.status, 202); assert.equal((await tables()).find(t => t.id === c).party, null, 'nothing moves until the cashier approves');
  const [move] = (await call('/api/requests', pos)).data.moves;
  assert.equal((await call(`/api/requests/move/${move.id}/approve`, waiter, {})).status, 403);
  assert.equal((await call(`/api/requests/move/${move.id}/approve`, pos, {})).status, 200);
  assert.equal((await call(`/api/requests/move/${move.id}/approve`, pos, {})).status, 409);
  assert.ok((await tables()).find(t => t.id === c).party);
  await order('move-2', a);
  assert.equal((await call(`/api/tables/${a}/move`, pos, { toTableId: c })).status, 409, 'a taken table is refused');
}));

test('joined tables share one bill, and paying it frees them all', { timeout: 60000 }, () => fixture(async ({ call, pos, menu, order, tables, pay }) => {
  const [a, b, c] = (await tables()).map(t => t.id);
  await order('join-1', a); await order('join-2', b);
  assert.equal((await call(`/api/tables/${a}/join`, pos, { tableIds: [b, c] })).status, 200);
  assert.deepEqual((await tables()).find(t => t.id === c).group.tables.map(t => t.id), [a, b, c]);
  assert.equal((await call(`/api/tables/${c}/unjoin`, pos, {})).status, 200);
  assert.equal((await tables()).find(t => t.id === c).group, null);
  const paid = await pay(b, 'join-pay');
  assert.equal(paid.status, 200, JSON.stringify(paid.data)); assert.equal(paid.data.receipt.total_cents, menu.price_cents * 2);
  for (const t of (await tables()).filter(t => [a, b].includes(t.id))) { assert.equal(t.party, null); assert.equal(t.group, null); }
}));

test('takeout tabs: listed once ordered, paid at pickup, then gone, and never counted as a table', { timeout: 60000 }, () => fixture(async ({ call, owner, pos, waiter, order, tables, pay }) => {
  const floor = (await tables()).length;
  const tab = (await call('/api/takeout', waiter, { name: 'Maria' })).data;
  assert.equal(tab.name, 'Takeout · Maria');
  assert.equal((await tables()).length, floor, 'an empty tab is not listed');
  await order('tab-1', tab.id, waiter);
  assert.equal((await tables()).find(t => t.id === tab.id).kind, 'takeout');
  assert.equal((await call('/api/admin/tables', owner)).data.length, floor);
  assert.equal((await call(`/api/tables/${tab.id}/join`, pos, { tableIds: [(await tables())[0].id] })).status, 400);
  assert.equal((await pay(tab.id, 'tab-pay')).status, 200);
  assert.equal((await tables()).length, floor);
  assert.equal((await call('/api/pos/today', pos)).data.summary.order_count, 1);
}));

test('shifts: ending one starts the next at zero and keeps its report', { timeout: 60000 }, () => fixture(async ({ call, owner, pos, waiter, menu, items }) => {
  const sale = id => call('/api/orders', pos, { clientId: id, items, cashTenderedCents: 1000000 });
  await sale('shift-1');
  const ended = await call('/api/pos/shifts/end', pos, {});
  assert.equal(ended.status, 201); assert.equal(ended.data.ended.revenue_cents, menu.price_cents);
  assert.equal((await call('/api/pos/shifts/end', pos, {})).status, 409, 'a double tap does not end the new shift');
  assert.equal((await call('/api/pos/shifts/end', waiter, {})).status, 403);
  await sale('shift-2');
  const { shifts, day } = (await call('/api/admin/shift-reports', owner)).data;
  assert.deepEqual(shifts.map(s => s.revenue_cents), [menu.price_cents, menu.price_cents]); assert.equal(day.revenue_cents, menu.price_cents * 2);
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Manila' });
  assert.equal((await call(`/api/pos/orders?date=${today}`, pos)).data.orders.length, 2);
  assert.equal((await call('/api/pos/orders?date=2999-01-01', pos)).status, 400);
}));

test('the till’s menu editor needs a code, waits before a second change, and tells the owner', { timeout: 60000 }, () => fixture(async ({ call, owner, pos, menu }) => {
  const price = { priceCents: menu.price_cents + 500 };
  assert.equal((await call(`/api/pos/menu/${menu.id}/price`, pos, price)).data.needsCode, true);
  await call('/api/admin/staff', owner, { name: 'Cora', role: 'pos', code: '8080' });
  assert.equal((await call(`/api/pos/menu/${menu.id}/price`, pos, price, { code: '8080' })).status, 200);
  assert.equal((await call(`/api/pos/menu/${menu.id}/price`, pos, { priceCents: 100 }, { code: '8080' })).status, 409);
  assert.equal((await call('/api/pos/menu/items', pos, { name: 'Test buko', category: menu.category, priceCents: 9000 }, { code: '8080' })).status, 201);
  const seen = (await call('/api/admin/menu-changes', owner)).data;
  assert.equal(seen.unseen, 2); assert.equal(seen.changes[1].staff_name, 'Cora');
}));

test('the price rise is off until the main owner sets a date, and can be undone', { timeout: 60000 }, () => fixture(async ({ call, owner, pos, menu }) => {
  const priceOf = async () => (await call('/api/menu', pos)).data.items.find(i => i.id === menu.id).price_cents;
  assert.ok(!(await call('/api/admin/price-rise', owner)).data.next);
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Manila' });
  const run = await call('/api/admin/price-rise/next', owner, { date: today }, { method: 'PUT' });
  assert.equal(run.status, 200); assert.ok(run.data.rose); assert.ok(await priceOf() > menu.price_cents);
  assert.equal((await call(`/api/admin/price-rise/${run.data.rose}/revert`, owner, {})).status, 200);
  assert.equal(await priceOf(), menu.price_cents);
  assert.equal((await call('/api/admin/price-rise/next', owner, { date: null }, { method: 'PUT' })).status, 200);
  assert.ok(!(await call('/api/admin/price-rise', owner)).data.next);
}));

test('on the house: an approver decides, stock leaves once, and it is never a sale', { timeout: 60000 }, () => fixture(async ({ call, owner, pos, menu, items, account, tables }) => {
  const table = { tableId: (await tables())[0].id, guests: 2 }, ask = clientId => call('/api/house-orders', pos, { clientId, items, table });
  assert.equal((await ask('house-0')).status, 409, 'someone must be able to approve');
  const squid = (await call('/api/inventory/items', owner, { operationId: op(), name: 'House squid', unit: 'portions', quantity: 10, threshold: 0 })).data;
  const setup = (await call('/api/admin/inventory/setup', owner)).data.find(m => m.id === menu.id);
  assert.equal((await call(`/api/admin/recipes/${menu.id}`, owner, { operationId: op(), expectedVersion: setup.recipe_version, mode: 'recipe', ingredients: [{ inventoryItemId: squid.id, qty: 1 }] }, { method: 'PUT' })).status, 200);
  const olga = await account('olga', 'Olga', { role: 'owner', powers: ['house'] }), vic = await account('vic', 'Vic', { role: 'viewer' });
  const asked = await ask('house-1');
  assert.equal(asked.status, 201, JSON.stringify(asked.data)); assert.equal((await ask('house-1')).data.id, asked.data.id, 'a retry is the same request');
  assert.equal((await call(`/api/admin/house/${asked.data.id}`, vic.cookie, { decision: 'approve' })).status, 403);
  assert.equal((await call(`/api/admin/house/${asked.data.id}`, owner, { decision: 'approve' })).status, 403, 'the shared main login cannot approve');
  assert.equal((await call(`/api/admin/house/${asked.data.id}`, olga.cookie, { decision: 'approve' })).data.status, 'approved');
  assert.equal((await call(`/api/admin/house/${asked.data.id}`, olga.cookie, { decision: 'approve' })).status, 409);
  assert.equal((await call('/api/inventory', owner)).data.find(i => i.id === squid.id).quantity, 9);
  assert.equal((await call('/api/pos/today', pos)).data.summary.order_count, 0);
  assert.equal((await tables())[0].party, null);
  assert.equal((await call(`/api/house-orders/${asked.data.id}/printed`, pos, {})).status, 200);
  assert.equal((await call('/api/house-orders', pos)).data.orders[0].printed, true);
}));

test('messages reach the chosen screen, replies reach the owner, and chats stay private', { timeout: 60000 }, () => fixture(async ({ call, owner, pos, waiter, account }) => {
  assert.equal((await call('/api/admin/messages', owner, { to: 'waiter', body: 'Table 4 is a birthday' })).status, 201);
  assert.equal((await call('/api/messages', pos)).data.threads.length, 0);
  const inbox = (await call('/api/messages', waiter)).data; assert.equal(inbox.unseen, 1);
  assert.equal((await call(`/api/messages/${inbox.threads[0].id}/reply`, waiter, { body: 'Noted' })).status, 201);
  assert.equal((await call(`/api/messages/${inbox.threads[0].id}/reply`, pos, { body: 'Not mine' })).status, 404);
  assert.ok(JSON.stringify((await call('/api/admin/messages', owner)).data).includes('Noted'));
  assert.equal((await call('/api/admin/messages', waiter)).status, 403);
  const mia = await account('mia', 'Mia', { role: 'manager', pages: ['sales'] });
  assert.equal((await call(`/api/chat/${mia.id}`, waiter, { body: 'Can I swap shifts?' })).status, 201);
  assert.equal((await call('/api/admin/chat', mia.cookie)).data.unread, 1);
  assert.equal((await call('/api/admin/chat', owner)).data.chats.length, 0, 'even the main owner does not see it');
}));

test('admin accounts reach only their own pages', { timeout: 60000 }, () => fixture(async ({ call, owner, account }) => {
  const mia = await account('mia', 'Mia', { role: 'manager', pages: ['sales'] }), vic = await account('vic', 'Vic', { role: 'viewer' }), ivy = await account('ivy', 'Ivy', { role: 'inventory' }), olga = await account('olga', 'Olga', { role: 'owner' });
  const status = async (who, url, body, method) => (await call(url, who.cookie, body, { method })).status;
  assert.deepEqual((await call('/api/me?role=admin', mia.cookie)).data.account.pages, ['sales']);
  assert.equal(await status(mia, '/api/admin/day'), 200);
  for (const url of ['/api/admin/security', '/api/admin/inventory', '/API/ADMIN/Security', '/api/admin/accounts']) assert.equal(await status(mia, url), 403, url);
  assert.equal(await status(vic, '/api/admin/security'), 200); assert.equal(await status(vic, '/api/admin/staff', { name: 'X', role: 'pos' }), 403);
  assert.equal(await status(ivy, '/api/inventory/insights'), 200); assert.equal(await status(ivy, '/api/admin/day'), 403);
  assert.equal(await status(olga, '/api/admin/staff', { name: 'New person', role: 'pos' }), 201);
  for (const [url, body] of [['/api/admin/reset-statistics', { password: 'test-password' }], ['/api/admin/accounts', { name: 'Z', role: 'owner', password: 'zzzzzzzzzzzz' }]]) assert.equal(await status(olga, url, body), 403, url);
  // Removing an account signs it out.
  assert.equal((await call(`/api/admin/accounts/${mia.id}`, owner, {}, { method: 'DELETE' })).status, 200);
  assert.equal(await status(mia, '/api/admin/day'), 401);
}));

test('staff access: several screens, limits, sign-in by code, and the PIN history', { timeout: 60000 }, () => fixture(async ({ call, owner, items }) => {
  const ana = (await call('/api/admin/staff', owner, { name: 'Ana', role: 'pos', code: '2468' })).data;
  const enter = (role, secret) => call('/api/login', '', { role, secret });
  assert.equal((await enter('waiter', '2468')).status, 403, 'the right code on a screen that isn’t theirs');
  assert.equal((await call(`/api/admin/staff/${ana.id}`, owner, { roles: ['pos', 'waiter'], limits: ['pay'] }, { method: 'PATCH' })).status, 200);
  assert.equal((await enter('waiter', '2468')).status, 200);
  const till = await enter('pos', '2468'); assert.equal(till.status, 200);
  const sale = await call('/api/orders', till.cookie, { clientId: 'no-pay', items, cashTenderedCents: 1000000 }, { code: '2468' });
  assert.equal(sale.status, 403, 'payments were unticked for Ana'); assert.match(sale.data.error, /Ana isn’t allowed to take payment/);
  assert.equal((await call('/api/orders', till.cookie, { clientId: 'can-order', deferredPayment: true, items }, { code: '2468' })).status, 201);
  const log = JSON.stringify((await call('/api/admin/pin-log', owner)).data);
  assert.ok(log.includes('Ana'), log); assert.ok(!log.includes('2468'), 'codes are never stored in the history');
}));

test('stock details: cost, figures per item, and removing an item', { timeout: 60000 }, () => fixture(async ({ call, owner, inspector, pos }) => {
  await call('/api/admin/staff', owner, { name: 'Ina', role: 'inventory', code: '9090' });
  const ina = { code: '9090' };
  const item = (await call('/api/inventory/items', inspector, { operationId: op(), name: 'Mussels', unit: 'kg', quantity: 4, threshold: 1 }, ina)).data;
  const costed = await call(`/api/inventory/${item.id}/cost`, inspector, { operationId: op(), expectedVersion: item.version, costCents: 12000 }, ina);
  assert.equal(costed.status, 200, JSON.stringify([item, costed.data])); assert.equal(costed.data.cost_cents, 12000);
  assert.equal((await call(`/api/inventory/${item.id}/cost`, inspector, { operationId: op(), expectedVersion: item.version, costCents: 1 }, ina)).status, 409, 'a stale screen is refused');
  assert.equal((await call('/api/inventory/insights', inspector)).data.items.find(i => i.id === item.id).cost_cents, 12000);
  assert.equal((await call(`/api/inventory/${item.id}`, pos, { operationId: op(), expectedVersion: costed.data.version }, { method: 'DELETE' })).data.needsCode, true);
  assert.equal((await call(`/api/inventory/${item.id}`, inspector, { operationId: op(), expectedVersion: costed.data.version }, { method: 'DELETE', ...ina })).status, 200);
  assert.ok(!(await call('/api/inventory', inspector)).data.some(i => i.id === item.id));
}));

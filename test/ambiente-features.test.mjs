import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { launch } from './support/server.mjs';
import { receiptBytes } from '../receipt-printing.js';

// Features brought over from Café Ambiente: staff codes, bill requests, required payment references,
// activity history, the sales report, reset statistics and inventory roles.
async function fixture(run) {
  const app = await launch();
  try {
    const owner = await app.login('admin'), pos = await app.login('pos'), waiter = await app.login('waiter'), inspector = await app.login('inventory');
    // Like app.request, with an optional staff code header.
    const call = async (url, cookie, body, { method, code } = {}) => {
      const response = await fetch(`${app.base}/rairock${url}`, { method: method ?? (body ? 'POST' : 'GET'),
        headers: { cookie, ...(body ? { 'Content-Type': 'application/json' } : {}), ...(code ? { 'X-Staff-Code': code } : {}) },
        body: body ? JSON.stringify(body) : undefined });
      return { status: response.status, data: await response.json() };
    };
    const menu = (await app.request('/api/menu', pos)).data.items.find(i => i.pricing_mode !== 'weight' && i.price_cents > 0);
    await run({ app, owner, pos, waiter, inspector, call, menu, items: [{ menuItemId: menu.id, qty: 1 }] });
  } finally { await app.close(); }
}

test('staff codes: off until someone in the position has one, then required and recorded', { timeout: 60000 }, () => fixture(async ({ app, owner, pos, waiter, call, items }) => {
  // No codes yet: the till works as before.
  assert.equal((await call('/api/orders', pos, { clientId: 'before-codes', items, cashTenderedCents: 100000 })).status, 201);
  // The owner adds a cashier with a code and a waiter, then gives the waiter a code.
  const ana = await call('/api/admin/staff', owner, { name: 'Ana', role: 'pos', code: '2468' });
  assert.equal(ana.status, 201);
  assert.equal((await call('/api/admin/staff', owner, { name: 'Ben', role: 'waiter', code: '2468' })).status, 400, 'codes are unique');
  const ben = (await call('/api/admin/staff', owner, { name: 'Ben', role: 'waiter' })).data;
  assert.equal((await call(`/api/admin/staff/${ben.id}/staff-code`, pos, { code: '1357' })).status, 403, 'only the owner sets codes');
  assert.equal((await call(`/api/admin/staff/${ben.id}`, waiter, { role: 'pos' }, { method: 'PATCH' })).status, 403);
  assert.equal((await call(`/api/admin/staff/${ben.id}/staff-code`, owner, { code: '1357' })).status, 200);
  assert.equal((await call(`/api/admin/staff/${ben.id}/staff-code`, owner, { code: '12' })).status, 400);

  const none = await call('/api/orders', pos, { clientId: 'no-code', items, cashTenderedCents: 100000 });
  assert.equal(none.status, 403); assert.equal(none.data.needsCode, true); assert.match(none.data.error, /staff code/);
  assert.equal((await call('/api/orders', pos, { clientId: 'wrong-code', items, cashTenderedCents: 100000 }, { code: '1357' })).status, 403, 'a waiter code does not open the till');
  const sale = await call('/api/orders', pos, { clientId: 'with-code', items, cashTenderedCents: 100000 }, { code: '2468' });
  assert.equal(sale.status, 201); assert.equal(sale.data.staff_name, 'Ana');
  assert.equal((await call('/api/staff-codes', pos)).data.required, true);
  assert.equal((await call('/api/staff-codes/check', pos, { code: '2468' })).data.name, 'Ana');

  // The waiter's order is recorded under Ben.
  const table = { tableId: 3, guests: 2, seatedAt: new Date().toISOString() };
  assert.equal((await call('/api/orders', waiter, { clientId: 'waiter-no-code', deferredPayment: true, table, items })).status, 403);
  const sent = await call('/api/orders', waiter, { clientId: 'waiter-code', deferredPayment: true, table, items }, { code: '1357' });
  assert.equal(sent.status, 201); assert.equal(sent.data.staff_name, 'Ben');

  // Moving Ben to the kitchen makes his code open nothing.
  assert.equal((await call(`/api/admin/staff/${ben.id}`, owner, { name: 'Benjie', role: 'kitchen' }, { method: 'PATCH' })).status, 200);
  const security = (await call('/api/admin/security', owner)).data;
  assert.deepEqual(security.staff.map(s => [s.name, s.role, !!s.has_code]).sort(), [['Ana', 'pos', true], ['Benjie', 'kitchen', true]]);
  assert.equal(security.lastUsers.pos.name, 'Ana');
  // No waiter has a code any more, so the waiter tablet works without one again.
  assert.equal((await call('/api/orders', waiter, { clientId: 'waiter-after-move', deferredPayment: true, table, items })).status, 201);
  // The owner never needs a code.
  assert.equal((await call('/api/orders', owner, { clientId: 'owner-sale', items, cashTenderedCents: 100000 })).status, 201);
  void app;
}));

test('waiter requests the bill; the cashier sees it, bills out with that method and a required reference', { timeout: 60000 }, () => fixture(async ({ pos, waiter, call, items, owner }) => {
  const table = { tableId: 4, guests: 3, seatedAt: new Date().toISOString() };
  assert.equal((await call('/api/tables/4/request-bill', waiter, { paymentMethod: 'card' })).status, 409, 'a free table has no bill');
  for (const id of ['req-a', 'req-b']) assert.equal((await call('/api/orders', waiter, { clientId: id, deferredPayment: true, table, items })).status, 201);
  assert.equal((await call('/api/tables/4/request-bill', pos, { paymentMethod: 'card' })).status, 403, 'only the waiter tablet asks for the bill');
  assert.equal((await call('/api/tables/4/request-bill', waiter, { paymentMethod: 'cheque' })).status, 400);
  assert.equal((await call('/api/tables/4/request-bill', waiter, { paymentMethod: 'qr' })).status, 200);
  let row = (await call('/api/tables', pos)).data.find(t => t.id === 4);
  assert.equal(row.bill_request.method, 'qr');
  // Dismissed, then asked again by card.
  assert.equal((await call('/api/tables/4/bill-request/dismiss', pos, {})).status, 200);
  assert.equal((await call('/api/tables', pos)).data.find(t => t.id === 4).bill_request, null);
  await call('/api/tables/4/request-bill', waiter, { paymentMethod: 'card' });
  const view = (await call('/api/tables/4/bill', pos)).data, total = view.orders.reduce((n, o) => n + o.total_cents, 0);
  const body = { clientId: 'req-pay', expectedBill: view.revision, expectedTotalCents: total, paymentMethod: 'card' };
  assert.equal((await call('/api/tables/4/pay-bill', pos, body)).status, 400, 'a card payment needs its reference number');
  const paid = await call('/api/tables/4/pay-bill', pos, { ...body, clientId: 'req-pay-2', paymentReference: 'AP-5521' });
  assert.equal(paid.status, 200, JSON.stringify(paid.data));
  assert.equal(paid.data.receipt.payment_reference, 'AP-5521');
  row = (await call('/api/tables', pos)).data.find(t => t.id === 4);
  assert.equal(row.party, null); assert.equal(row.bill_request, null, 'billing out clears the request');
  const activity = (await call('/api/admin/activity?days=1', owner)).data.entries;
  assert.ok(activity.some(e => /asked for the bill · paying by Card/.test(e.what)));
  assert.ok(activity.some(e => /paid by Card \(ref AP-5521\)/.test(e.what)));
}));

test('sales report, activity history and reset statistics', { timeout: 60000 }, () => fixture(async ({ app, owner, pos, call, items, menu }) => {
  await call('/api/orders', pos, { clientId: 'report-cash', items, cashTenderedCents: 100000 });
  await call('/api/orders', pos, { clientId: 'report-qr', items, paymentMethod: 'qr', paymentReference: 'GC-1' });
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Manila' }).format(new Date());
  assert.equal((await call(`/api/admin/sales-report?from=${today}&to=2020-01-01`, owner)).status, 400);
  assert.equal((await call(`/api/admin/sales-report?from=${today}&to=${today}`, pos)).status, 403);
  const report = (await call(`/api/admin/sales-report?from=${today}&to=${today}`, owner)).data;
  assert.equal(report.summary.orders, 2);
  assert.equal(report.summary.qr_cents, menu.price_cents);
  assert.equal(report.orders.find(o => o.paid_by === 'QR / App').reference, 'GC-1');
  assert.equal(report.bestSellers[0].qty, 2);

  assert.equal((await call('/api/admin/reset-statistics', owner, { password: 'wrong' })).status, 401);
  const reset = await call('/api/admin/reset-statistics', owner, { password: 'test-password' });
  assert.equal(reset.status, 200); assert.equal(reset.data.cleared, 2);
  assert.ok(fs.existsSync(path.join(app.dir, 'rairock-backups', reset.data.backup)), 'a copy of the database is saved first');
  assert.equal((await call(`/api/admin/sales-report?from=${today}&to=${today}`, owner)).data.summary.orders, 0);
  const entries = (await call('/api/admin/activity?days=1', owner)).data.entries;
  assert.equal(entries.length, 1); assert.match(entries[0].what, /Reset sales statistics/);
  // Order numbers start again and the menu is still there.
  const next = await call('/api/orders', pos, { clientId: 'after-reset', items, cashTenderedCents: 100000 });
  assert.equal(next.status, 201); assert.equal(next.data.receipt_no, 1001);
}));

test('inventory roles: owner, inspector and cashier add items, and cashier stock always needs a code', { timeout: 60000 }, () => fixture(async ({ owner, pos, inspector, call }) => {
  const op = () => crypto.randomUUID();
  assert.equal((await call('/api/inventory/items', inspector, { operationId: op(), name: 'Squid', unit: 'kg', quantity: 4, threshold: 1 })).data.needsCode, true, 'the inspector signs a new item');
  const squid = (await call('/api/inventory/items', owner, { operationId: op(), name: 'Squid', unit: 'kg', quantity: 4, threshold: 1 })).data;
  // The inspector changes the reorder level (in grams, stored in kg).
  const set = await call(`/api/inventory/${squid.id}/threshold`, inspector, { operationId: op(), expectedVersion: squid.version, threshold: 5000, unit: 'g' });
  assert.equal(set.status, 200, JSON.stringify(set.data)); assert.equal(set.data.threshold, 5); assert.equal(set.data.low, true);
  // The cashier can read stock, but every change needs the cashier's own code, even before codes are in use.
  assert.equal((await call('/api/inventory', pos)).status, 200);
  const count = { operationId: op(), entries: [{ itemId: squid.id, amount: 4000, unit: 'g' }] };
  const refused = await call('/api/inventory/counts', pos, count);
  assert.equal(refused.status, 403); assert.equal(refused.data.needsCode, true);
  await call('/api/admin/staff', owner, { name: 'Cora', role: 'pos', code: '8080' });
  const counted = await call('/api/inventory/counts', pos, count, { code: '8080' });
  assert.equal(counted.status, 200, JSON.stringify(counted.data));
  const history = (await call(`/api/inventory/history?itemId=${squid.id}`, owner)).data.rows;
  assert.equal(history[0].actor_name, 'Cora'); assert.equal(history[0].kind, 'count');
  assert.ok(history.some(r => r.kind === 'threshold'));
  // The cashier sees what each dish uses, and adds items with their own code only.
  assert.equal((await call('/api/inventory/recipes', pos)).status, 200);
  const crab = { operationId: op(), name: 'Crab', unit: 'kg', quantity: 1, threshold: 0 };
  assert.equal((await call('/api/inventory/items', pos, crab)).status, 403);
  assert.equal((await call('/api/inventory/items', pos, crab, { code: '8080' })).status, 201);
}));

test('printed receipts say Order #, show who served, and carry the BIR notice', () => {
  const text = receiptBytes({ receipt_label: '1042', created_at: new Date().toISOString(), status: 'paid', staff_name: 'Ana', items: [{ name: 'Fish', qty: 1, unit_price_cents: 10000 }], subtotal_cents: 10000, tax_cents: 0, total_cents: 10000, payment_method: 'card', payment_reference: 'AP-1' }).toString('ascii');
  for (const part of ['Order #1042', 'Served by Ana', 'Paid by', 'Card', 'AP-1', 'THIS DOCUMENT IS NOT VALID', 'FOR CLAIM OF INPUT TAX']) assert.ok(text.includes(part), part);
  assert.ok(!text.includes('Receipt #'));
  assert.ok(!receiptBytes({ test: true, created_at: new Date().toISOString(), items: [], subtotal_cents: 0, tax_cents: 0, total_cents: 0 }).toString('ascii').includes('INPUT TAX'), 'test prints skip it');
});

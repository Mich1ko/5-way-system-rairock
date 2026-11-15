import assert from 'node:assert/strict';
import test from 'node:test';
import { launch } from './support/server.mjs';
import { readPayment } from '../payment.js';
import { receiptBytes } from '../receipt-printing.js';

test('payment input: cash needs enough tendered, card and QR record no cash', () => {
  assert.deepEqual(readPayment({ cashTenderedCents: 500 }, 450), { method: 'cash', reference: null, tendered: 500, change: 50 });
  assert.deepEqual(readPayment({}, 450, { cashOptional: true }), { method: 'cash', reference: null, tendered: null, change: null });
  assert.throws(() => readPayment({ cashTenderedCents: 400 }, 450), /less than the total/);
  assert.deepEqual(readPayment({ paymentMethod: 'card', paymentReference: ' 0042 ', cashTenderedCents: 9999 }, 450), { method: 'card', reference: '0042', tendered: null, change: null });
  assert.deepEqual(readPayment({ paymentMethod: 'qr', paymentReference: 'GC-889' }, 450), { method: 'qr', reference: 'GC-889', tendered: null, change: null });
  // Card and QR need their reference number.
  assert.throws(() => readPayment({ paymentMethod: 'qr' }, 450), /reference number/);
  assert.throws(() => readPayment({ paymentMethod: 'card', paymentReference: '  ' }, 450), /reference number/);
  assert.throws(() => readPayment({ paymentMethod: 'cheque' }, 450), /cash, card or QR/);
  assert.throws(() => readPayment({ paymentMethod: 'qr', paymentReference: 'x'.repeat(41) }, 450), /40 characters/);
});

test('card and QR payments are recorded on sales, completed orders and table bills', async () => {
  const app = await launch();
  try {
    const owner = await app.login('admin'), pos = await app.login('pos');
    const item = (await app.request('/api/menu', pos)).data.items.find(i => i.pricing_mode !== 'weight' && i.price_cents > 0);
    const items = [{ menuItemId: item.id, qty: 1 }];
    assert.equal((await app.request('/api/orders', pos, { clientId: 'pay-card-no-ref', items, paymentMethod: 'card' })).status, 400, 'a card payment needs its reference');

    const card = await app.request('/api/orders', pos, { clientId: 'pay-card', items, paymentMethod: 'card', paymentReference: 'APP123' });
    assert.equal(card.status, 201, JSON.stringify(card.data));
    assert.equal(card.data.payment_method, 'card');
    assert.equal(card.data.payment_reference, 'APP123');
    assert.equal(card.data.cash_tendered_cents, null);
    assert.equal(card.data.change_cents, null);
    const printed = receiptBytes(card.data).toString('ascii');
    assert.match(printed, /Paid by\s+Card/);
    assert.match(printed, /Ref\s+APP123/);
    assert.equal((await app.request('/api/orders', pos, { clientId: 'pay-bad', items, paymentMethod: 'cheque' })).status, 400);
    assert.equal((await app.request('/api/orders', pos, { clientId: 'pay-deferred-method', items, deferredPayment: true, paymentMethod: 'qr' })).status, 400);

    const cash = await app.request('/api/orders', pos, { clientId: 'pay-cash', items, cashTenderedCents: card.data.total_cents + 100 });
    assert.equal(cash.data.payment_method, 'cash');
    assert.equal(cash.data.change_cents, 100);

    // A completed order paid later in step 4.
    const open = (await app.request('/api/orders', pos, { clientId: 'pay-later', items, deferredPayment: true })).data;
    const settled = await app.request('/api/pos/pay-completed', pos, { clientId: 'pay-later-qr', orderClientId: open.client_id, paymentMethod: 'qr', paymentReference: 'GCASH-1', expectedTotalCents: open.total_cents });
    assert.equal(settled.status, 200, JSON.stringify(settled.data));
    assert.equal(settled.data.status, 'paid');
    assert.equal(settled.data.payment_method, 'qr');
    assert.equal(settled.data.cash_tendered_cents, null);

    // A table bill with two unpaid orders, paid by card in one go.
    const table = { tableId: 2, guests: 2, seatedAt: new Date().toISOString() };
    for (const id of ['bill-card-a', 'bill-card-b']) await app.request('/api/orders', pos, { clientId: id, deferredPayment: true, table, items });
    const view = (await app.request('/api/tables/2/bill', pos)).data;
    const total = item.price_cents * 2 + Math.round(item.price_cents * 2 * (view.taxRate ?? 0));
    const bill = await app.request('/api/tables/2/pay-bill', pos, { clientId: 'bill-card', expectedBill: view.revision, expectedTotalCents: total, paymentMethod: 'card', paymentReference: '7788' });
    assert.equal(bill.status, 200, JSON.stringify(bill.data));
    assert.equal(bill.data.receipt.payment_method, 'card');
    assert.equal(bill.data.receipt.payment_reference, '7788');
    assert.equal(bill.data.receipt.change_cents, null);
    assert.ok(bill.data.receipts.every(o => o.payment_method === 'card' && o.cash_tendered_cents === null));
    assert.equal((await app.request('/api/tables', pos)).data.find(t => t.id === 2).party, null);

    const summary = (await app.request('/api/pos/today', pos)).data.summary;
    assert.equal(summary.card_cents, card.data.total_cents + total);
    assert.equal(summary.qr_cents, settled.data.total_cents);
    assert.equal(summary.cash_cents, cash.data.total_cents);

    const date = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Manila' }).format(new Date());
    const kpi = (await app.request(`/api/admin/kpi?from=${date}&to=${date}`, owner)).data;
    assert.deepEqual(kpi.payments.card, { receipts: 3, gross_cents: summary.card_cents });
    assert.deepEqual(kpi.payments.qr, { receipts: 1, gross_cents: summary.qr_cents });
    assert.deepEqual(kpi.payments.cash, { receipts: 1, gross_cents: summary.cash_cents });
  } finally { await app.close(); }
});

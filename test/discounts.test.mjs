import assert from 'node:assert/strict';
import test from 'node:test';
import { launch } from './support/server.mjs';

test('RaiRock saves, validates, edits and reports manual discounts across both tills', async () => {
  const app = await launch({ taxRate: 0.12 });
  try {
    const { request, login } = app;
    const owner = await login('admin'), pos = await login('pos'), barista = await login('barista');
    const item = (await request('/api/menu/requests', owner,
      { name: 'Discount test meal', category: 'Seafood', priceCents: 10000 })).data;
    const items = [{ menuItemId: item.id, qty: 1 }];
    const discount = { kind: 'percent', value: 1250, label: 'PWD', reason: 'Approved manual deduction' };
    const body = { clientId: 'discount-percent', items, discount, cashTenderedCents: 10000 };
    const sale = await request('/api/orders', pos, body);
    assert.equal(sale.status, 201);
    assert.equal(sale.data.subtotal_cents, 10000);
    assert.equal(sale.data.discount_cents, 1250);
    assert.equal(sale.data.tax_cents, 1050);
    assert.equal(sale.data.total_cents, 9800);
    assert.equal(sale.data.change_cents, 200);
    assert.deepEqual(JSON.parse(sale.data.discount_json), discount);
    assert.equal((await request('/api/orders', pos, body)).data.id, sale.data.id);
    assert.equal((await request('/api/orders', pos, { ...body, clientId: 'short-cash', cashTenderedCents: 9799 })).status, 400);

    // Invalid deductions must be rejected rather than silently discarded.
    for (const invalid of [
      { ...discount, value: 10001 }, { ...discount, value: -1 },
      { ...discount, value: 1.5 }, { ...discount, reason: ' ' },
      { ...discount, label: 'Unknown' }, { ...discount, kind: 'unknown' },
      { ...discount, kind: 'fixed', value: 10001 },
    ]) {
      const result = await request('/api/orders', pos, { ...body, clientId: `invalid-${JSON.stringify(invalid)}`.slice(0, 100), discount: invalid });
      assert.equal(result.status, 400);
    }

    const fixed = { kind: 'fixed', value: 2000, label: 'Senior', reason: 'Approved fixed deduction' };
    const editItems = sale.data.items.map(l => ({ id: l.id, menuItemId: l.menu_item_id, qty: l.qty }));
    const editPath = `/api/orders/${sale.data.id}`;
    const edited = await request(editPath, pos, { items: editItems, discount: fixed }, 'PATCH');
    assert.equal(edited.status, 200);
    assert.equal(edited.data.order.discount_cents, 2000);
    assert.equal(edited.data.order.total_cents, 8960);
    assert.equal(edited.data.differenceCents, -840);
    assert.deepEqual(JSON.parse(edited.data.order.discount_json), fixed);

    // Item-only edits retain the existing deduction.
    const more = await request(editPath, pos, { items: [{ ...editItems[0], qty: 2 }] }, 'PATCH');
    assert.equal(more.status, 200);
    assert.equal(more.data.order.discount_cents, 2000);
    assert.equal(more.data.order.total_cents, 20160);
    assert.equal((await request(editPath, pos, { items: editItems, discount: { ...fixed, value: 10001 } }, 'PATCH')).status, 400);
    const removed = await request(editPath, pos, { items: editItems, discount: null }, 'PATCH');
    assert.equal(removed.status, 200);
    assert.equal(removed.data.order.discount_cents, 0);
    assert.equal(removed.data.order.discount_json, 'null');
    assert.equal(removed.data.order.total_cents, 11200);

    const barSale = await request('/api/orders', barista, { ...body, clientId: 'discount-barista', discount: { ...fixed, label: '' } });
    assert.equal(barSale.status, 201);
    assert.equal(barSale.data.total_cents, 8960);
    assert.equal(barSale.data.discount_cents, 2000);
    assert.equal((await request(`/api/orders/${barSale.data.id}`, pos, { items, discount: null }, 'PATCH')).status, 403);
    const report = (await request('/api/admin/day', owner)).data;
    assert.equal(report.summary.order_count, 2);
    assert.equal(report.summary.gross_cents, 20160);
    assert.equal(report.orders.find(o => o.id === barSale.data.id).discount_cents, 2000);
    assert.equal((await request(`/api/orders/${barSale.data.id}/void`, barista, { reason: 'Test reversal' })).status, 200);
    assert.equal((await request('/api/admin/day', owner)).data.summary.gross_cents, 11200);
  } finally { await app.close(); }
});

import assert from 'node:assert/strict';
import test from 'node:test';
import { launch } from './support/server.mjs';
import { manilaRange } from '../kpi-report.js';

test('Manila date ranges reject impossible dates and compare with the period just before', () => {
  assert.equal(manilaRange('2026-02-31', '2026-02-31'), null);
  assert.equal(manilaRange('2026-03-02', '2026-03-01'), null);
  assert.equal(manilaRange('2025-01-01', '2026-03-01'), null);
  const range = manilaRange('2026-03-08', '2026-03-14');
  assert.equal(range.days, 7);
  assert.equal(range.previousFrom, '2026-03-01');
  assert.equal(range.previousTo, '2026-03-07');
  assert.equal(new Date(range.start).toISOString(), '2026-03-07T16:00:00.000Z');
});

test('KPI report covers every till, discounts, voids, item mix and busiest hours', async () => {
  const app = await launch();
  try {
    const owner = await app.login('admin'), pos = await app.login('pos');
    const menu = (await app.request('/api/menu', pos)).data.items.filter(i => i.pricing_mode !== 'weight' && i.price_cents > 0);
    const food = menu.find(i => i.prep_station === 'kitchen'), drink = menu.find(i => i.prep_station === 'none' && /beer|liquor/i.test(i.category));
    const sell = (clientId, extra) => app.request('/api/orders', pos, { clientId, cashTenderedCents: 1e7, ...extra });
    const table = await sell('kpi-table', { table: { tableId: 1, guests: 2, seatedAt: new Date().toISOString() }, items: [{ menuItemId: food.id, qty: 2 }],
      discount: { kind: 'percent', value: 2000, label: 'Senior', reason: 'Senior citizen ID' } });
    assert.equal(table.status, 201, JSON.stringify(table.data));
    const takeout = await sell('kpi-takeout', { items: [{ menuItemId: drink.id, qty: 1 }] });
    const voided = await sell('kpi-void', { items: [{ menuItemId: drink.id, qty: 3 }] });
    assert.equal((await app.request(`/api/orders/${voided.data.id}/void`, pos, { reason: 'Wrong order' })).status, 200);

    const date = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Manila' }).format(new Date());
    const path = `/api/admin/kpi?from=${date}&to=${date}`;
    assert.equal((await app.request(path, pos)).status, 403);
    assert.equal((await app.request('/api/admin/kpi?from=2026-02-31&to=2026-02-31', owner)).status, 400);
    const report = (await app.request(path, owner)).data;
    const paid = [table.data, takeout.data];
    assert.equal(report.receipts, 2);
    assert.equal(report.table_receipts, 1);
    assert.equal(report.counter_receipts, 1);
    assert.equal(report.gross_cents, paid.reduce((n, o) => n + o.total_cents, 0));
    assert.equal(report.net_sales_cents, paid.reduce((n, o) => n + o.subtotal_cents - o.discount_cents, 0));
    assert.equal(report.discount_cents, table.data.discount_cents);
    assert.ok(table.data.discount_cents > 0);
    assert.deepEqual(report.discounts, [{ label: 'Senior', receipts: 1, discount_cents: table.data.discount_cents }]);
    assert.equal(report.void_count, 1);
    assert.equal(report.void_cents, voided.data.total_cents);
    assert.equal(report.daily.length, 1);
    assert.equal(report.daily[0].net_sales_cents, report.net_sales_cents);
    assert.equal(report.previous.receipts, 0);
    assert.equal(report.heatmap.flat().reduce((n, cell) => n + cell.receipts, 0), 2);
    assert.equal(report.heatmap.flat().reduce((n, cell) => n + cell.net_sales_cents, 0), report.net_sales_cents);
    assert.deepEqual(report.topItems.map(i => i.name).sort(), [food.name, drink.name].sort());
    assert.equal(report.topItems.find(i => i.name === drink.name).qty, 1, 'voided items are excluded');
    assert.deepEqual(report.stations.map(s => s.name).sort(), ['Bar / drinks', 'Kitchen']);
    assert.equal(report.categories.reduce((n, c) => n + c.revenue_cents, 0), food.price_cents * 2 + drink.price_cents);
  } finally { await app.close(); }
});

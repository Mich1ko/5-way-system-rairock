import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import { launch } from './support/server.mjs';

test('RaiRock tables preserve portion prices, group parties in KPIs, and release after bill-out', async () => {
  const app = await launch();
  try {
    const { request, login } = app;
    const owner = await login('admin'), pos = await login('pos'), stock = await login('inventory');
    assert.equal((await request('/api/tables')).status, 401);
    assert.equal((await request('/api/admin/tables', pos)).status, 401);
    assert.equal((await request('/api/tables', stock)).status, 401);
    assert.equal(fs.existsSync(path.join(app.dir, 'data.db')), false);
    const tables = (await request('/api/tables', pos)).data;
    assert.equal(tables.length, 10);
    assert.ok(tables.every(t => /^Table \d+$/.test(t.name)));
    const table = tables[0], seatedAt = new Date().toISOString();
    const menu = (await request('/api/menu', pos)).data;
    assert.equal(menu.receipt.name, 'RaiRock Seafoods');
    const item = menu.items.find(i => i.pricing_mode === 'weight');
    const order = { clientId: 'table-portion', table: { tableId: table.id, guests: 3, customerTag: 'vip', seatedAt },
      items: [{ menuItemId: item.id, qty: 1, manualPrice: true, unitPriceCents: 45000, weightValue: 650, weightUnit: 'g' }], cashTenderedCents: 50000 };
    assert.equal((await request('/api/orders', pos, { ...order, table: { ...order.table, guests: 0 } })).status, 400);
    const sale = await request('/api/orders', pos, order);
    assert.equal(sale.status, 201);
    assert.equal(sale.data.table_name, table.name);
    assert.equal(sale.data.items[0].weight_value, 650);
    assert.equal(sale.data.total_cents, 45000);
    assert.equal((await request('/api/orders', pos, order)).data.id, sale.data.id);
    const extra = await request('/api/orders', pos, { ...order, clientId: 'same-party-extra', items: [{ ...order.items[0], unitPriceCents: 20000, weightValue: 300 }] });
    assert.equal(extra.status, 201);
    const occupied = (await request('/api/tables', pos)).data.find(t => t.id === table.id);
    assert.equal(occupied.party.receipts.length, 2);
    assert.equal(occupied.party.total_cents, 65000);
    assert.equal((await request(`/api/admin/tables/${table.id}`, owner, undefined, 'DELETE')).status, 409);
    const date = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Manila' }).format(new Date());
    const metricsPath = `/api/admin/table-metrics?from=${date}&to=${date}`;
    assert.equal((await request(metricsPath, pos)).status, 401);
    const metrics = (await request(metricsPath, owner)).data;
    assert.equal(metrics.paid_visits, 1);
    assert.equal(metrics.guests_served, 3);
    assert.equal(metrics.net_sales_cents, 65000);
    assert.equal(metrics.daily[0].net_sales_cents, 65000);
    assert.equal(metrics.eating.count, 0);
    assert.equal((await request('/api/admin/table-metrics?from=2026-02-31&to=2026-02-31', owner)).status, 400);
    assert.equal((await request(`/api/tables/${table.id}/bill-out`, pos, {})).status, 200);
    assert.equal((await request('/api/tables', pos)).data.find(t => t.id === table.id).party, null);
    assert.equal((await request(metricsPath, owner)).data.occupancy.count, 1);
    assert.equal((await request(`/api/admin/tables/${table.id}`, owner, { name: 'Window', seats: 2, x: 450, y: 300 }, 'PATCH')).data.name, 'Window');
    assert.equal((await request(`/api/admin/tables/${table.id}`, owner, undefined, 'DELETE')).status, 200);
    const created = await request('/api/admin/tables', owner, { name: 'Patio', seats: 4 });
    assert.equal(created.status, 201);
    assert.equal((await request('/api/admin/tables', owner, { name: 'Patio', seats: 4 })).status, 400);
    assert.equal((await request(`/api/orders/${extra.data.id}/void`, pos, { reason: 'Test reversal' })).status, 200);
    assert.equal((await request(metricsPath, owner)).data.net_sales_cents, 45000);
  } finally { await app.close(); }
});

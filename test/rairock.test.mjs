import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { io } from 'socket.io-client';
import { launch } from './support/server.mjs';

test('standalone RaiRock preserves sales, receipts, live kitchen, stock and credentials', async () => {
  const app = await launch();
  let socket;
  try {
    const { request, login } = app;
    assert.equal(fs.existsSync(path.join(app.dir, 'data.db')), false);
    assert.equal(fs.existsSync(path.join(app.dir, 'rairock.db')), true);
    for (const role of ['pos', 'barista', 'kitchen', 'inventory', 'admin']) {
      const redirect = await fetch(`${app.base}/${role}`, { redirect: 'manual' });
      assert.equal(redirect.headers.get('location'), `/rairock/${role}`);
      const protectedPage = await fetch(`${app.base}/rairock/${role}`, { redirect: 'manual' });
      assert.equal(protectedPage.headers.get('location'), `/rairock/login?role=${role}`);
    }
    assert.equal((await request('/api/menu')).status, 401);
    const owner = await login('admin'), pos = await login('pos');
    const kitchen = await login('kitchen'), barista = await login('barista');
    assert.match(owner, /^session_rairock=/);
    assert.equal((await request('/api/me?role=admin', pos)).status, 401);
    assert.equal((await request('/api/menu', owner)).data.items.length, 179);
    assert.equal((await request('/pos.webmanifest')).data.start_url, '/rairock/pos');
    assert.match((await fetch(`${app.base}/rairock/brand/logo.png`)).headers.get('content-type'), /image\/png/);
    const item = await request('/api/menu/requests', owner,
      { name: 'Grilled Fish', category: 'Seafood', priceCents: 25000 });
    assert.equal(item.status, 201);
    const menu = (await request('/api/menu', pos)).data;
    assert.equal(menu.receipt.name, 'RaiRock Seafoods');
    socket = io(app.base, { auth: { store: 'rairock' }, extraHeaders: { cookie: kitchen },
      transports: ['websocket'], reconnection: false, timeout: 5000 });
    await new Promise((resolve, reject) => { socket.once('connect', resolve); socket.once('connect_error', reject); });
    const event = new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Missing kitchen update')), 5000);
      socket.once('order.created', order => { clearTimeout(timer); resolve(order); });
    });
    const saleBody = { clientId: 'offline-sale-1', createdAt: new Date().toISOString(),
      cashTenderedCents: 30000, items: [{ menuItemId: item.data.id, qty: 1 }] };
    const sale = await request('/api/orders', pos, saleBody);
    assert.equal(sale.status, 201);
    assert.equal(sale.data.total_cents, 25000);
    assert.equal(sale.data.change_cents, 5000);
    assert.equal((await event).id, sale.data.id);
    const retry = await request('/api/orders', pos, saleBody);
    assert.equal(retry.data.id, sale.data.id);
    assert.equal((await request('/api/kitchen/tickets', kitchen)).data.length, 1);
    assert.equal((await request(`/api/orders/${sale.data.id}/kitchen`, kitchen, { status: 'preparing' }, 'PATCH')).status, 200);
    assert.equal((await request(`/api/orders/${sale.data.id}/kitchen`, kitchen, { status: 'ready' }, 'PATCH')).status, 200);
    assert.equal((await request('/api/kitchen/tickets', kitchen)).data.length, 0);
    const barSale = await request('/api/orders', barista, { ...saleBody, clientId: 'bar-sale-1' });
    assert.equal(barSale.status, 201);
    assert.match(barSale.data.receipt_label, /^B-/);
    assert.equal((await request(`/api/orders/${barSale.data.id}/void`, pos, { reason: 'Wrong till' })).status, 403);
    const edited = await request(`/api/orders/${sale.data.id}`, pos,
      { items: [{ id: sale.data.items[0].id, menuItemId: item.data.id, qty: 2 }] }, 'PATCH');
    assert.equal(edited.status, 200);
    assert.equal(edited.data.order.total_cents, 50000);
    assert.equal((await request(`/api/orders/${sale.data.id}/void`, pos, { reason: 'Test refund' })).status, 200);
    const report = (await request('/api/admin/day', owner)).data;
    assert.equal(report.summary.order_count, 1);
    assert.equal(report.summary.void_count, 1);
    const stockUser = await login('inventory');
    const stock = await request('/api/inventory/items', stockUser,
      { name: 'Fish', unit: 'kg', quantity: 5, threshold: 2 });
    assert.equal(stock.status, 201);
    assert.equal((await request(`/api/inventory/${stock.data.id}/stock`, stockUser,
      { kind: 'used', amount: 4 })).status, 200);
    assert.equal((await request('/api/inventory', stockUser)).data[0].low, true);
    assert.equal((await request('/api/admin/pins/pos', owner, { pin: '2468' })).status, 200);
    assert.equal((await request('/api/login', '', { role: 'pos', secret: '5678' })).status, 401);
    assert.equal((await request('/api/login', '', { role: 'pos', secret: '2468' })).status, 200);
    assert.equal(fs.existsSync(path.join(app.dir, 'data.db')), false);
  } finally { socket?.disconnect(); await app.close(); }
});

import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { launch } from './support/server.mjs';

const TOKEN = 'test-only-summary-secret-'.repeat(2);
const read = async (base, headers = {}, method = 'GET') => { const r = await fetch(`${base}/rairock/api/owner-summary`, { headers, method }); return { status: r.status, data: await r.json().catch(() => null) }; };
test('the owner summary needs its key, shares totals only, and is off without one', { timeout: 60000 }, async () => {
  process.env.OWNER_SUMMARY_TOKEN = TOKEN;
  let server = await launch();
  try {
    assert.equal((await read(server.base)).status, 401);
    assert.equal((await read(server.base, { Authorization: 'Bearer wrong' })).status, 401);
    const { status, data } = await read(server.base, { Authorization: `Bearer ${TOKEN}` });
    assert.equal(status, 200);
    assert.deepEqual(Object.keys(data).sort(), ['at', 'date', 'low_stock', 'store', 'summary', 'tables', 'top_items', 'unpaid']);
    assert.equal(data.summary.gross_cents, 0);
    assert.ok(data.tables.total > 0);
    assert.equal(data.tables.occupied, 0);
    assert.equal((await read(server.base, { Authorization: `Bearer ${TOKEN}` }, 'POST')).status, 404, 'read only');
    const days = async (query, key = TOKEN) => { const r = await fetch(`${server.base}/rairock/api/owner-summary/days?${query}`, { headers: { Authorization: `Bearer ${key}` } }); return { status: r.status, data: await r.json() }; };
    const today = data.date;
    assert.equal((await days(`from=${today}&to=${today}`, 'wrong')).status, 401);
    assert.equal((await days(`from=${today}&to=2020-01-01`)).status, 400);
    assert.equal((await days('from=2020-01-01&to=2026-01-01')).status, 400);
    assert.deepEqual((await days(`from=${today}&to=${today}`)).data, { from: today, to: today, since: null, days: [] });
    const db = new DatabaseSync(`${server.dir}/rairock.db`), add = db.prepare("INSERT INTO orders (client_id, station, receipt_no, created_at, payment_method, subtotal_cents, tax_cents, total_cents, kitchen_status, status) VALUES (?, 'cashier', ?, ?, 'cash', ?, 0, ?, 'done', ?)");
    // 11:30 PM and 12:30 AM in Manila are different days; an unpaid order is neither a sale nor a void.
    [['2026-12-30T15:30:00.000Z', 1000, 'paid'], ['2026-12-30T16:30:00.000Z', 2000, 'paid'], ['2026-12-31T04:00:00.000Z', 500, 'voided'], ['2026-12-31T05:00:00.000Z', 700, 'open']].forEach(([at, cents, status], i) => add.run(`t${i}`, 9000 + i, at, cents, cents, status));
    db.close();
    assert.deepEqual((await days('from=2026-12-01&to=2026-12-31')).data, { from: '2026-12-01', to: '2026-12-31', since: '2026-12-30', days: [
      { date: '2026-12-30', order_count: 1, gross_cents: 1000, void_count: 0, void_cents: 0 }, { date: '2026-12-31', order_count: 1, gross_cents: 2000, void_count: 1, void_cents: 500 }] });
    const admin = await fetch(`${server.base}/rairock/api/admin/day`, { headers: { Authorization: `Bearer ${TOKEN}` } });
    assert.equal(admin.status, 401, 'the key opens nothing else');
  } finally { await server.close(); delete process.env.OWNER_SUMMARY_TOKEN; }
  server = await launch();
  try { assert.equal((await read(server.base, { Authorization: `Bearer ${TOKEN}` })).status, 404); } finally { await server.close(); }
});

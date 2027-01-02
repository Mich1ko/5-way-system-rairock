import assert from 'node:assert/strict';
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
    const admin = await fetch(`${server.base}/rairock/api/admin/day`, { headers: { Authorization: `Bearer ${TOKEN}` } });
    assert.equal(admin.status, 401, 'the key opens nothing else');
  } finally { await server.close(); delete process.env.OWNER_SUMMARY_TOKEN; }
  server = await launch();
  try { assert.equal((await read(server.base, { Authorization: `Bearer ${TOKEN}` })).status, 404); } finally { await server.close(); }
});

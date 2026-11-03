import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { DatabaseSync } from 'node:sqlite';
import { registerReceiptPrinting } from '../receipt-printing.js';

function setup({ fail = () => false } = {}) {
  const db = new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE orders (id INTEGER PRIMARY KEY, station TEXT DEFAULT 'cashier', receipt_no INTEGER, status TEXT, kitchen_status TEXT,
      kitchen_completed_at TEXT, barista_completed_at TEXT, kitchen_ticket_revision INTEGER DEFAULT 0, barista_ticket_revision INTEGER DEFAULT 0,
      created_at TEXT, ordered_at TEXT, edited_at TEXT, voided_at TEXT, table_name TEXT);
    CREATE TABLE order_items (id INTEGER PRIMARY KEY, order_id INTEGER, name TEXT, qty INTEGER, unit_price_cents INTEGER, prep_station TEXT, note TEXT);`);
  const attachItems = orders => orders.map(o => ({ ...o, receipt_label: String(o.receipt_no), items: db.prepare('SELECT * FROM order_items WHERE order_id=?').all(o.id) }));
  const sent = [];
  const send = async (bytes, printer) => { if (fail(printer)) throw new Error('Printer offline'); sent.push({ printer, text: bytes.subarray(11).toString('ascii') }); };
  const app = express(); app.use(express.json());
  const requireRole = () => (req, res, next) => { req.role = 'pos'; next(); };
  const env = { RECEIPT_PRINTER: 'Cashier', KITCHEN_PRINTER: 'Kitchen', BARISTA_PRINTER: 'Barista' };
  const { stations } = registerReceiptPrinting(app, requireRole, () => ({ name: 'RaiRock Seafoods' }), db, { attachItems, send, env, platform: 'win32', stationIntervalMs: 0 });
  const now = () => new Date(Date.now() + 1000).toISOString();
  const order = (id, items, extra = {}) => {
    db.prepare("INSERT INTO orders(id,receipt_no,status,kitchen_status,created_at,table_name) VALUES (?,?,?,?,?,?)").run(id, 1000 + id, extra.status ?? 'paid', 'new', extra.created_at ?? now(), 'Table 4');
    for (const [name, prep_station, price] of items) db.prepare('INSERT INTO order_items(order_id,name,qty,unit_price_cents,prep_station) VALUES (?,?,1,?,?)').run(id, name, price, prep_station);
  };
  return { db, app, stations, sent, order, now, take: printer => sent.filter(s => s.printer === printer) };
}

test('each station prints only its own items, without prices, once per ticket revision', async () => {
  const { db, stations, order, sent, now, take } = setup();
  order(1, [['Grilled Pompano', 'kitchen', 45000], ['Iced Coffee', 'barista', 12000]]);
  await stations.run();
  const [kitchen] = take('Kitchen'), [barista] = take('Barista');
  assert.match(kitchen.text, /KITCHEN ORDER/); assert.match(kitchen.text, /1 x Grilled Pompano/);
  assert.doesNotMatch(kitchen.text, /Iced Coffee|PHP/);
  assert.match(barista.text, /BARISTA ORDER/); assert.match(barista.text, /1 x Iced Coffee/);
  assert.doesNotMatch(barista.text, /Pompano|PHP/);
  assert.equal(take('Cashier').length, 0);

  await stations.run();
  assert.equal(sent.length, 2, 'a printed ticket is not printed again');

  // Only the kitchen's part changed: only the kitchen prints again.
  db.prepare('UPDATE orders SET kitchen_ticket_revision=1, edited_at=? WHERE id=1').run(now());
  await stations.run();
  assert.equal(take('Kitchen').length, 2); assert.match(take('Kitchen')[1].text, /ORDER CHANGED/);
  assert.equal(take('Barista').length, 1);

  db.prepare("UPDATE orders SET status='voided', kitchen_status='cancelled', voided_at=? WHERE id=1").run(now());
  await stations.run();
  assert.match(take('Kitchen')[2].text, /CANCELLED/); assert.match(take('Barista')[1].text, /CANCELLED/);
});

test('tickets open before the printer was set up and voids of unprinted tickets are not printed', async () => {
  const { db, stations, order, sent, now } = setup();
  order(1, [['Sinigang', 'kitchen', 30000]], { created_at: '2026-01-01T00:00:00Z' });
  await stations.run();
  assert.equal(sent.length, 0);
  db.prepare("UPDATE orders SET status='voided', voided_at=? WHERE id=1").run(now());
  await stations.run();
  assert.equal(sent.length, 0);
});

test('cashier receipt keeps prices and leaves saved station tickets to the station printers', async () => {
  const { app, take } = setup();
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  try {
    const body = { id: 7, receipt_no: 1007, status: 'paid', created_at: new Date().toISOString(), items: [{ name: 'Grilled Pompano', qty: 1, unit_price_cents: 45000, prep_station: 'kitchen' }, { name: 'Iced Coffee', qty: 1, unit_price_cents: 12000, prep_station: 'barista' }], subtotal_cents: 57000, tax_cents: 0, total_cents: 57000, printParts: { receipt: true, slip: true } };
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/pos/print`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    assert.equal(response.status, 200);
    const [receipt] = take('Cashier');
    assert.match(receipt.text, /Grilled Pompano/); assert.match(receipt.text, /Iced Coffee/); assert.match(receipt.text, /PHP 570\.00/);
    assert.doesNotMatch(receipt.text, /KITCHEN ORDER|BARISTA ORDER/);
  } finally { await new Promise(resolve => server.close(resolve)); }
});

test('a failed station print is reported and printed again only when the cashier retries', async () => {
  let down = true;
  const { stations, order, take } = setup({ fail: printer => down && printer === 'Kitchen' });
  order(1, [['Kinilaw', 'kitchen', 25000]]);
  await stations.run();
  assert.deepEqual(stations.status('kitchen'), { failed: 1, error: 'Printer offline' });
  await stations.run();
  assert.equal(take('Kitchen').length, 0, 'not retried by itself');
  down = false;
  stations.retry('kitchen');
  await stations.run();
  assert.equal(take('Kitchen').length, 1);
  assert.equal(stations.status('kitchen').failed, 0);
});

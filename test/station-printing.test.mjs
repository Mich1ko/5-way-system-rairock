import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { DatabaseSync } from 'node:sqlite';
import { registerReceiptPrinting } from '../receipt-printing.js';
import { registerStationPrinting } from '../station-printing.js';

function setup({ fail = () => false } = {}) {
  const db = new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE orders (id INTEGER PRIMARY KEY, client_id TEXT, station TEXT DEFAULT 'cashier', receipt_no INTEGER, status TEXT, kitchen_status TEXT,
      kitchen_completed_at TEXT, kitchen_ticket_revision INTEGER DEFAULT 0, kitchen_removed_json TEXT, kitchen_removed_at TEXT,
      created_at TEXT, ordered_at TEXT, edited_at TEXT, voided_at TEXT, received_at TEXT, till_slip INTEGER, table_name TEXT);
    CREATE TABLE order_items (id INTEGER PRIMARY KEY, order_id INTEGER, name TEXT, qty INTEGER, unit_price_cents INTEGER, prep_station TEXT, note TEXT);`);
  const attachItems = orders => orders.map(o => ({ ...o, receipt_label: String(o.receipt_no), items: db.prepare('SELECT * FROM order_items WHERE order_id=?').all(o.id) }));
  const sent = [];
  const send = async (bytes, printer) => { if (fail(printer)) throw new Error('Printer offline'); sent.push({ printer, text: bytes.subarray(11).toString('ascii') }); };
  const app = express(); app.use(express.json());
  const requireRole = () => (req, res, next) => { req.role = 'pos'; next(); };
  const env = { RECEIPT_PRINTER: 'Cashier', KITCHEN_PRINTER: 'Kitchen', BARISTA_PRINTER: 'Barista' }; // the retired Barista printer is ignored
  const { stations } = registerReceiptPrinting(app, requireRole, () => ({ name: 'RaiRock Seafoods' }), db, { attachItems, send, env, platform: 'win32', stationIntervalMs: 0 });
  const now = () => new Date(Date.now() + 1000).toISOString();
  const order = (id, items, extra = {}) => {
    db.prepare("INSERT INTO orders(id,client_id,receipt_no,status,kitchen_status,created_at,table_name) VALUES (?,'c-'||?,?,?,?,?,?)").run(id, id, 1000 + id, extra.status ?? 'paid', 'new', extra.created_at ?? now(), 'Table 4');
    for (const [name, prep_station, price] of items) db.prepare('INSERT INTO order_items(order_id,name,qty,unit_price_cents,prep_station) VALUES (?,?,1,?,?)').run(id, name, price, prep_station);
  };
  return { db, app, stations, sent, order, now, take: printer => sent.filter(s => s.printer === printer) };
}

test('the kitchen printer prints only food, without prices, once per ticket revision', async () => {
  const { db, stations, order, sent, now, take } = setup();
  order(1, [['Grilled Pompano', 'kitchen', 45000], ['San Mig Light', 'none', 9000], ['Old iced coffee', 'barista', 12000]]);
  await stations.run();
  const [kitchen] = take('Kitchen');
  assert.match(kitchen.text, /KITCHEN ORDER/); assert.match(kitchen.text, /1 x Grilled Pompano/);
  assert.doesNotMatch(kitchen.text, /San Mig|coffee|PHP/i);
  assert.equal(take('Barista').length, 0, 'no drinks ticket prints anywhere');
  assert.equal(take('Cashier').length, 0);

  await stations.run();
  assert.equal(sent.length, 1, 'a printed ticket is not printed again');

  db.prepare('UPDATE orders SET kitchen_ticket_revision=1, edited_at=? WHERE id=1').run(now());
  await stations.run();
  assert.equal(take('Kitchen').length, 2); assert.match(take('Kitchen')[1].text, /ORDER CHANGED/);

  db.prepare("UPDATE orders SET status='voided', kitchen_status='cancelled', voided_at=? WHERE id=1").run(now());
  await stations.run();
  assert.match(take('Kitchen')[2].text, /CANCELLED/); assert.equal(take('Barista').length, 0);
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
    const body = { id: 7, receipt_no: 1007, status: 'paid', created_at: new Date().toISOString(), items: [{ name: 'Grilled Pompano', qty: 1, unit_price_cents: 45000, prep_station: 'kitchen' }, { name: 'Iced Coffee', qty: 1, unit_price_cents: 12000, prep_station: 'none' }], subtotal_cents: 57000, tax_cents: 0, total_cents: 57000, printParts: { receipt: true, slip: true } };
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

test('a ticket the kitchen tablet printed while the laptop was away is never printed again by the laptop', async () => {
  const { db, stations, order, take, now } = setup();
  order(1, [['Kinilaw', 'kitchen', 25000]]); order(2, [['Sinigang', 'kitchen', 30000]]);
  const client = String(db.prepare('SELECT client_id FROM orders WHERE id=1').get().client_id ?? '').replace(/[^\w-]/g, '');
  assert.equal(stations.printedByTablet('kitchen', `order:1.${client}:0`), true);
  assert.equal(stations.printedByTablet('kitchen', 'order:2.someone-elses:0'), false, 'a ticket of an earlier order with the same number');
  assert.equal(stations.printedByTablet('kitchen', { toString: 1 }), false);
  await stations.run();
  assert.equal(take('Kitchen').length, 1); assert.match(take('Kitchen')[0].text, /Sinigang/);
  db.prepare("UPDATE orders SET status='voided', voided_at=? WHERE id=1").run(now());
  await stations.run();
  assert.match(take('Kitchen')[1].text, /CANCELLED/); assert.match(take('Kitchen')[1].text, /Kinilaw/, 'its cancellation still prints');
});

test('an order that reached the server long after it was made still prints in the kitchen', async () => {
  const { db, stations, order, take, now } = setup();
  await stations.run();
  order(1, [['Kinilaw', 'kitchen', 25000]], { created_at: new Date(Date.now() - 2 * 3_600_000).toISOString() });
  await stations.run(); assert.equal(take('Kitchen').length, 0, 'from before the printer was on');
  db.prepare('UPDATE orders SET received_at=? WHERE id=1').run(now());
  await stations.run(); assert.equal(take('Kitchen').length, 1);
});

test('food already done is not called off on paper, and its failed ticket stops alerting', async () => {
  let down = false;
  const { db, stations, order, take, now } = setup({ fail: printer => down && printer === 'Kitchen' });
  order(1, [['Kinilaw', 'kitchen', 25000]]);
  await stations.run();
  db.prepare("UPDATE orders SET kitchen_completed_at=?, kitchen_status='ready' WHERE id=1").run(now());
  db.prepare("UPDATE orders SET status='voided', voided_at=? WHERE id=1").run(now());
  await stations.run();
  assert.equal(take('Kitchen').length, 1);
  down = true; order(2, [['Sinigang', 'kitchen', 30000]]);
  await stations.run(); assert.equal(stations.status('kitchen').failed, 1);
  db.prepare("UPDATE orders SET kitchen_completed_at=?, kitchen_status='ready' WHERE id=2").run(now());
  assert.equal(stations.status('kitchen').failed, 0);
});

test('a ticket the till already printed comes out marked as a copy, and a change to it as a change', async () => {
  const { db, stations, order, now, take } = setup();
  order(1, [['Sisig', 'kitchen', 25000]]); db.prepare('UPDATE orders SET till_slip = 1 WHERE id = 1').run();
  await stations.run(); assert.match(take('Kitchen')[0].text, /COPY, PRINTED AT TILL/);
  db.prepare('UPDATE orders SET kitchen_ticket_revision = 1, edited_at = ? WHERE id = 1').run(now());
  await stations.run(); assert.match(take('Kitchen')[1].text, /ORDER CHANGED/); assert.doesNotMatch(take('Kitchen')[1].text, /COPY/);
});

test('the till hears which kitchen slips it printed, and calling the order off reaches a printer that was away', async () => {
  const { app, db, stations, order, now, take } = setup(), server = app.listen(0, '127.0.0.1'); await new Promise(r => server.once('listening', r));
  const post = async (url, body) => (await fetch(`http://127.0.0.1:${server.address().port}${url}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })).json();
  try {
    const slip = { created_at: now(), items: [{ name: 'Sisig', qty: 1, prep_station: 'kitchen' }], printParts: { receipt: false, slip: true, slipStations: ['kitchen'] } };
    assert.deepEqual((await post('/api/pos/print', { ...slip, offline: true })).slips, ['kitchen']);
    assert.deepEqual((await post('/api/pos/print', { ...slip, id: 1 })).slips, [], 'the kitchen printer prints that one itself');
    // Printed at the till while the kitchen's printer was away, then called off: the kitchen has that paper.
    order(1, [['Sisig', 'kitchen', 25000]]); await post('/api/pos/slip-printed', { id: 1, revision: 0 });
    db.prepare("UPDATE orders SET status='voided', voided_at=? WHERE id=1").run(now());
    await stations.run(); assert.match(take('Kitchen').at(-1).text, /CANCELLED/);
    // The till printed the CANCELLED slip too: nothing more to say.
    const sent = take('Kitchen').length; order(2, [['Sinigang', 'kitchen', 30000]]); await post('/api/pos/slip-printed', { id: 2, revision: 0 });
    db.prepare("UPDATE orders SET status='voided', voided_at=? WHERE id=2").run(now()); await post('/api/pos/slip-printed', { id: 2, revision: 0, cancelled: true });
    await stations.run(); assert.equal(take('Kitchen').length, sent);
  } finally { await new Promise(r => server.close(r)); }
});

test('retrying while the printer’s laptop is away keeps the warning', async () => {
  let online = true, down = true; const { db } = setup(), printed = [];
  const attachItems = orders => orders.map(o => ({ ...o, items: [{ name: 'Sisig', qty: 1, prep_station: 'kitchen' }] }));
  const printing = registerStationPrinting({ db, attachItems, intervalMs: 0, slipBytes: o => Buffer.from(o.banner ?? 'new'), printers: { online: () => online, submit: async (_, bytes) => { if (down) throw new Error('Out of paper'); printed.push(bytes.toString()); return {}; } } });
  db.prepare("INSERT INTO orders(id,receipt_no,status,kitchen_status,created_at) VALUES (1,1001,'paid','new',?)").run(new Date(Date.now() + 1000).toISOString());
  await printing.run(); assert.equal(printing.status('kitchen').failed, 1);
  online = false; assert.equal(printing.retry('kitchen'), false); assert.equal(printing.status('kitchen').failed, 1);
  online = true; down = false; assert.equal(printing.retry('kitchen'), true); await printing.run(); assert.deepEqual(printed, ['new']);
});

test('a ticket reported as failed may be in the kitchen, so calling the order off prints CANCELLED', async () => {
  let down = true; const { db, stations, order, now, take } = setup({ fail: () => down });
  order(1, [['Kinilaw', 'kitchen', 25000]]); await stations.run(); stations.dismiss('kitchen'); down = false;
  db.prepare("UPDATE orders SET status='voided', voided_at=? WHERE id=1").run(now());
  await stations.run(); assert.equal(take('Kitchen').length, 1); assert.match(take('Kitchen')[0].text, /CANCELLED/);
});

test('a failed ticket stops alerting once its changed version printed', async () => {
  let down = true; const { db, stations, order, now } = setup({ fail: () => down });
  order(1, [['Kinilaw', 'kitchen', 25000]]); await stations.run(); assert.equal(stations.status('kitchen').failed, 1); down = false;
  db.prepare('UPDATE orders SET kitchen_ticket_revision = 1, edited_at = ? WHERE id = 1').run(now());
  assert.equal(stations.status('kitchen').failed, 1, 'not printed yet');
  await stations.run(); assert.equal(stations.status('kitchen').failed, 0);
});

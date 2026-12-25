import { powersOf } from './admin-accounts.js';
import { houseSlipBytes } from './receipt-printing.js';

// ---------- On the house ----------
// The cashier picks a table and the items and asks; any one admin with the 'house' right approves or declines in
// their own admin panel, and the first answer decides. Only then do the ingredients leave the stock, and the whole
// order prints on the cashier printer as an ON THE HOUSE ORDER. It's never a sale: these orders live here and never
// in `orders`, so no sales figure, order list, table bill or history can count them.
const WAIT_MS = 12 * 3_600_000; // a request nobody answered is dropped, so it can't be approved days later

export function initHouseOrders(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS house_orders (
      id           INTEGER PRIMARY KEY,
      client_id    TEXT    NOT NULL UNIQUE,
      status       TEXT    NOT NULL DEFAULT 'pending', -- pending | approved | declined | cancelled
      requested_at TEXT    NOT NULL,
      requested_by TEXT,
      table_name   TEXT    NOT NULL,
      guests       INTEGER,
      items        TEXT    NOT NULL,                   -- JSON: what to make and what to take out of stock
      closed_at    TEXT,
      printed_at   TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_house_orders_status ON house_orders(status, requested_at);
    CREATE TABLE IF NOT EXISTS house_answers (
      house_id INTEGER NOT NULL,
      staff_id INTEGER NOT NULL,
      name     TEXT    NOT NULL,
      decision TEXT    NOT NULL,                       -- approve | decline
      at       TEXT    NOT NULL,
      PRIMARY KEY (house_id, staff_id)
    );
  `);
}

export function registerHouseOrders({ app, db, requireRole, dayRange, storeBroadcast, logActivity, readOrderLines, stockService, printReceiptBytes }) {
  const approvers = () => db.prepare('SELECT id, name, admin_role, admin_powers FROM staff WHERE active = 1 AND admin_role IS NOT NULL ORDER BY name').all().filter((s) => powersOf(s).includes('house'));
  const dropOld = () => db.prepare("UPDATE house_orders SET status = 'cancelled', closed_at = ? WHERE status = 'pending' AND requested_at < ?").run(new Date().toISOString(), new Date(Date.now() - WAIT_MS).toISOString());
  const load = (id) => db.prepare('SELECT * FROM house_orders WHERE id = ?').get(Number(id));

  function view(h) {
    const answers = db.prepare('SELECT staff_id, name, decision FROM house_answers WHERE house_id = ? ORDER BY at').all(h.id), items = JSON.parse(h.items);
    // While it waits: everyone who can approve. Afterwards: who answered.
    const people = h.status === 'pending' ? approvers().map((a) => ({ id: a.id, name: a.name, decision: null })) : answers.map((a) => ({ id: a.staff_id, name: a.name, decision: a.decision }));
    return { id: h.id, label: `H-${h.id}`, status: h.status, requested_at: h.requested_at, requested_by: h.requested_by, table_name: h.table_name, guests: h.guests,
      items: items.map(({ name, qty, note, weight_value, weight_unit, prep_station }) => ({ name, qty, note, weight_value, weight_unit, prep_station })),
      value_cents: items.reduce((n, i) => n + i.unit_price_cents * i.qty, 0), approvers: people, closed_at: h.closed_at, printed: !!h.printed_at };
  }
  const changed = (h, extra = {}) => storeBroadcast(['pos', 'admin']).emit('house.updated', { id: h.id, label: `H-${h.id}`, status: h.status, table_name: h.table_name, ...extra });
  const markPrinted = (h) => { db.prepare('UPDATE house_orders SET printed_at = ? WHERE id = ?').run(new Date().toISOString(), h.id); changed(h); };
  // On the server's own receipt printer. Without one, the till that shows it prints on its own printer and reports
  // back (/printed); until then the till shows "Not printed yet" with a Print button.
  async function print(h) {
    const sent = await printReceiptBytes(houseSlipBytes({ ...view(h), reprint: !!h.printed_at }));
    if (sent) markPrinted(h);
    return sent;
  }

  // ----- The till -----
  app.get('/api/house-orders', requireRole('pos'), (req, res) => {
    dropOld();
    const [from] = dayRange();
    res.json({ approvers: approvers().map((a) => a.name), orders: db.prepare("SELECT * FROM house_orders WHERE status = 'pending' OR requested_at >= ? ORDER BY id DESC").all(from).map(view) });
  });
  app.post('/api/house-orders', requireRole('pos'), (req, res) => {
    const { clientId, items, table } = req.body ?? {};
    if (typeof clientId !== 'string' || !clientId || clientId.length > 100) return res.status(400).json({ error: 'clientId is required' });
    const sent = db.prepare('SELECT * FROM house_orders WHERE client_id = ?').get(clientId);
    if (sent) return res.json(view(sent));
    const at = db.prepare('SELECT * FROM floor_tables WHERE id = ? AND active = 1').get(Number(table?.tableId));
    if (!at) return res.status(400).json({ error: 'Choose the table first' });
    const guests = Number.isInteger(table.guests) && table.guests >= 1 && table.guests <= 50 ? table.guests : null;
    if (!approvers().length) return res.status(409).json({ error: 'No admin is set to approve On the house orders yet. Ask the owner to tick it in Staff & access → Admin accounts.' });
    const now = new Date().toISOString(), read = readOrderLines(items, now);
    if (read.error) return res.status(400).json({ error: read.error });
    const lines = read.lines.map((l) => ({ menu_item_id: l.menuItem.id, name: l.menuItem.name, qty: l.qty, unit_price_cents: l.unit_price_cents, note: l.note, weight_value: l.weight_value, weight_unit: l.weight_unit, prep_station: l.prep_station, piece_id: l.piece_id }));
    const h = load(db.prepare('INSERT INTO house_orders (client_id, requested_at, requested_by, table_name, guests, items) VALUES (?, ?, ?, ?, ?, ?)')
      .run(clientId, now, req.staff?.name ?? null, at.name, guests, JSON.stringify(lines)).lastInsertRowid);
    res.locals.codeDetail = `H-${h.id} · ${h.table_name}`;
    logActivity(req, 'house.asked', `Asked for an on the house order H-${h.id} for ${h.table_name}: ${lines.map((l) => `${l.qty} × ${l.name}`).join(', ')}`);
    changed(h);
    res.status(201).json(view(h));
  });
  app.post('/api/house-orders/:id/cancel', requireRole('pos'), (req, res) => {
    const h = load(req.params.id);
    if (!h) return res.status(404).json({ error: 'Not found' });
    if (h.status !== 'pending') return res.status(409).json({ error: `This was already ${h.status}` });
    db.prepare("UPDATE house_orders SET status = 'cancelled', closed_at = ? WHERE id = ?").run(new Date().toISOString(), h.id);
    logActivity(req, 'house.cancelled', `Cancelled on the house order H-${h.id} for ${h.table_name}`);
    changed(load(h.id));
    res.json({ ok: true });
  });
  const approved = (req, res) => {
    const h = load(req.params.id);
    if (h?.status === 'approved') return h;
    res.status(409).json({ error: 'Only an approved order prints' });
    return null;
  };
  app.post('/api/house-orders/:id/print', requireRole('pos'), async (req, res, next) => {
    try {
      const h = approved(req, res);
      if (h) res.json({ printed: await print(h) });
    } catch (e) { next(e); }
  });
  // The till printed it on its own printer.
  app.post('/api/house-orders/:id/printed', requireRole('pos'), (req, res) => {
    const h = approved(req, res); if (!h) return;
    markPrinted(h);
    res.json({ ok: true });
  });

  // ----- The approvers (and the main owner, who sees the list but answers from an account with the right) -----
  app.get('/api/admin/house', (req, res) => {
    dropOld();
    const since = new Date(Date.now() - 30 * 86_400_000).toISOString();
    res.json({ me: req.staff?.id ?? null, approvers: approvers().map((a) => ({ id: a.id, name: a.name })),
      orders: db.prepare("SELECT * FROM house_orders WHERE status = 'pending' OR requested_at >= ? ORDER BY id DESC LIMIT 200").all(since).map(view) });
  });
  app.post('/api/admin/house/:id', (req, res) => {
    const me = approvers().find((a) => a.id === req.staff?.id), decision = req.body?.decision;
    if (!me) return res.status(403).json({ error: 'Only the admins set as approvers can answer this' });
    if (!['approve', 'decline'].includes(decision)) return res.status(400).json({ error: 'Approve or decline' });
    dropOld();
    const h = load(req.params.id);
    if (!h) return res.status(404).json({ error: 'Not found' });
    if (h.status !== 'pending') return res.status(409).json({ error: `This was already ${h.status}` });
    const now = new Date().toISOString(), status = decision === 'approve' ? 'approved' : 'declined';
    let announce = () => {};
    db.exec('SAVEPOINT house_answer');
    try {
      db.prepare('INSERT INTO house_answers (house_id, staff_id, name, decision, at) VALUES (?, ?, ?, ?, ?)').run(h.id, me.id, me.name, decision, now);
      const cashier = { role: 'pos', staff: h.requested_by ? { name: h.requested_by } : null };
      if (status === 'approved') announce = stockService.takeOut(cashier, JSON.parse(h.items), 'house', `On the house H-${h.id} · ${h.table_name}`);
      db.prepare('UPDATE house_orders SET status = ?, closed_at = ? WHERE id = ?').run(status, now, h.id);
      logActivity(req, `house.${status}`, `${status === 'approved' ? 'Approved' : 'Declined'} on the house order H-${h.id} for ${h.table_name}`);
      db.exec('RELEASE house_answer');
    } catch (err) {
      db.exec('ROLLBACK TO house_answer; RELEASE house_answer');
      throw err;
    }
    announce();
    const after = load(h.id);
    changed(after, { answered: true });
    res.json(view(after));
    // Nothing printed here: the till prints it on its own printer (`print`), or shows it as not printed yet.
    if (status === 'approved') void print(after).catch((e) => { console.error('On the house print failed:', e.message); return false; }).then((sent) => { if (!sent) changed(after, { print: true }); });
  });
}

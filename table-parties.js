// ---------- Parties on the floor: moving, joining tables for one bill, and takeout tabs ----------
// Which tables are joined and what's open on them is worked out in rairock-tables.js; these are the actions.

export function initTableParties(db) {
  const columns = new Set(db.prepare('PRAGMA table_info(floor_tables)').all().map((c) => c.name));
  if (!columns.has('join_group')) db.exec('ALTER TABLE floor_tables ADD COLUMN join_group INTEGER'); // the joined tables' shared number
  if (!columns.has('kind')) db.exec("ALTER TABLE floor_tables ADD COLUMN kind TEXT NOT NULL DEFAULT 'table'"); // table | takeout
  // The tables an order's party sat at before (',4,7,'), so one that was held up on a tablet finds out they moved.
  if (!db.prepare('PRAGMA table_info(orders)').all().some((c) => c.name === 'moved_from')) db.exec('ALTER TABLE orders ADD COLUMN moved_from TEXT');
  // A waiter's request to move a party to another table, waiting for the cashier.
  db.exec(`
    CREATE TABLE IF NOT EXISTS table_moves (
      id            INTEGER PRIMARY KEY,
      from_table_id INTEGER NOT NULL,
      to_table_id   INTEGER NOT NULL,
      requested_at  TEXT    NOT NULL,
      requested_by  TEXT,
      status        TEXT    NOT NULL DEFAULT 'waiting', -- waiting | approved | rejected | replaced
      closed_at     TEXT,
      closed_by     TEXT
    );
  `);
}

const fail = (status, message) => { throw Object.assign(new Error(message), { status }); };

export function registerTableParties({ app, db, requireRole, SELLERS, dayRange, localDate, logActivity, storeBroadcast, loadOrder, tableService }) {
  const { openTableOrders, announceTables, groupIds, groupName, setGroup, closeMoves } = tableService;
  const table = (id) => db.prepare('SELECT * FROM floor_tables WHERE id = ? AND active = 1').get(Number(id));
  const announceRequests = () => storeBroadcast(['pos', 'waiter', 'admin']).emit('requests.updated');

  function checkMove(from, to) {
    if (!from || !to) fail(404, 'Table not found');
    if (from.id === to.id) fail(400, 'Choose a different table');
    if (from.kind === 'takeout' || to.kind === 'takeout') fail(400, 'A takeout tab doesn’t move to a table');
    if (!openTableOrders(from.id).length) fail(409, `${from.name} has no party to move`);
    if (openTableOrders(to.id).length) fail(409, `${to.name} is taken. Choose a free table.`);
    if (to.join_group && to.join_group !== from.join_group) fail(409, `${to.name} is joined to another table. Unjoin it first.`);
  }

  // Moves a party (its orders still on the floor, paid or not, and any bill request) to a free table.
  function moveParty(req, from, to) {
    checkMove(from, to);
    const orders = openTableOrders(from.id);
    db.exec('SAVEPOINT move_write');
    try {
      const move = db.prepare("UPDATE orders SET table_id = ?, table_name = ?, moved_from = COALESCE(moved_from, ',') || ? || ',' WHERE id = ?");
      for (const o of orders) move.run(to.id, to.name, String(from.id), o.id);
      // A joined table's party takes its place in the joined bill with it.
      const place = db.prepare('UPDATE floor_tables SET bill_requested_at = ?, bill_request_method = ?, bill_requested_by = ?, join_group = ?, joined_at = ? WHERE id = ?');
      const stays = from.join_group && from.join_group === to.join_group, now = new Date().toISOString();
      place.run(from.bill_requested_at, from.bill_request_method, from.bill_requested_by, from.join_group, from.joined_at, to.id);
      place.run(null, null, null, stays ? from.join_group : null, stays ? from.joined_at : null, from.id);
      db.prepare('UPDATE floor_tables SET freed_at = ? WHERE id = ?').run(now, from.id);
      closeMoves([from.id], now);
      logActivity(req, 'table.moved', `Moved the party at ${from.name} to ${to.name} (${orders.length} order${orders.length === 1 ? '' : 's'})`);
      db.exec('RELEASE move_write');
    } catch (err) {
      db.exec('ROLLBACK TO move_write; RELEASE move_write');
      throw err;
    }
    // The kitchen's tickets show the table's name.
    for (const o of orders) storeBroadcast(['kitchen', 'pos', 'waiter', 'admin']).emit('order.updated', loadOrder(o.id));
    announceTables();
  }

  // What's waiting for the cashier today.
  app.get('/api/requests', requireRole(...SELLERS), (req, res) => {
    const moves = db.prepare(
      `SELECT m.*, f.name AS from_name, t.name AS to_name FROM table_moves m
         LEFT JOIN floor_tables f ON f.id = m.from_table_id LEFT JOIN floor_tables t ON t.id = m.to_table_id
        WHERE m.status = 'waiting' AND m.requested_at >= ? ORDER BY m.id`).all(dayRange()[0]);
    res.json({ moves, today: localDate() });
  });

  // The cashier moves a party straight away; a waiter's move waits for the cashier's approval.
  app.post('/api/tables/:id/move', requireRole(...SELLERS), (req, res) => {
    const from = table(req.params.id), to = table(req.body?.toTableId);
    checkMove(from, to);
    if (req.role === 'waiter') {
      const now = new Date().toISOString(), by = req.staff?.name ?? null;
      // Asking again for the same party replaces the earlier request.
      db.prepare("UPDATE table_moves SET status = 'replaced', closed_at = ?, closed_by = ? WHERE status = 'waiting' AND from_table_id = ?").run(now, by, from.id);
      db.prepare('INSERT INTO table_moves (from_table_id, to_table_id, requested_at, requested_by) VALUES (?, ?, ?, ?)').run(from.id, to.id, now, by);
      res.locals.codeDetail = `Asked to move ${from.name} to ${to.name}`;
      announceRequests();
      return res.status(202).json({ requested: true, message: `Asked the cashier to move ${from.name} to ${to.name}` });
    }
    moveParty(req, from, to);
    res.locals.codeDetail = `Moved ${from.name} to ${to.name}`;
    res.json({ moved: true, message: `${from.name} moved to ${to.name}` });
  });

  app.post('/api/requests/move/:id/:answer(approve|reject)', requireRole('pos'), (req, res) => {
    const move = db.prepare("SELECT * FROM table_moves WHERE id = ? AND status = 'waiting'").get(Number(req.params.id));
    if (!move) return res.status(409).json({ error: 'That move was already approved or rejected' });
    const from = table(move.from_table_id), to = table(move.to_table_id), approve = req.params.answer === 'approve';
    if (approve) moveParty(req, from, to);
    db.prepare('UPDATE table_moves SET status = ?, closed_at = ?, closed_by = ? WHERE id = ?')
      .run(approve ? 'approved' : 'rejected', new Date().toISOString(), req.staff?.name ?? null, move.id);
    res.locals.codeDetail = `${approve ? 'Approved' : 'Rejected'} moving ${from?.name ?? '?'} to ${to?.name ?? '?'} (asked by ${move.requested_by ?? 'a waiter'})`;
    announceRequests();
    res.json({ ok: true });
  });

  // A family sitting over several tables can pay one bill. Each table keeps its own orders (the kitchen still sees
  // which table), but Bill out on any of them bills them all together, and paying frees them all. A free table can be
  // joined too, for guests still coming.
  app.post('/api/tables/:id/join', requireRole(...SELLERS), (req, res) => {
    const first = table(req.params.id);
    const others = Array.isArray(req.body?.tableIds) ? [...new Set(req.body.tableIds.map(Number))].filter((id) => id !== first?.id) : [];
    if (!first || others.some((id) => !table(id))) return res.status(404).json({ error: 'Table not found' });
    if (!others.length || others.length > 30) return res.status(400).json({ error: 'Choose the tables to join' });
    if ([first.id, ...others].some((id) => table(id).kind === 'takeout')) return res.status(400).json({ error: 'A takeout tab can’t be joined with tables' });
    const members = [...new Set([first.id, ...others].flatMap(groupIds))].sort((a, b) => a - b), name = groupName(members);
    // Always a new number: a moved party can take its old number to another table.
    setGroup(members, db.prepare('SELECT COALESCE(MAX(join_group), 0) + 1 AS n FROM floor_tables').get().n);
    logActivity(req, 'tables.joined', `Joined ${name} for one bill`);
    res.locals.codeDetail = `Joined ${name}`;
    announceTables();
    res.json({ ok: true, message: `${name} joined · one bill` });
  });
  app.post('/api/tables/:id/unjoin', requireRole(...SELLERS), (req, res) => {
    const own = table(req.params.id), rest = own ? groupIds(own.id).filter((id) => id !== own.id) : [];
    if (!own?.join_group) return res.status(409).json({ error: `${own?.name ?? 'That table'} isn’t joined to another table` });
    tableService.leaveGroup(own.id);
    logActivity(req, 'tables.unjoined', `${own.name} taken off the joined bill with ${groupName(rest)}`);
    res.locals.codeDetail = `Unjoined ${own.name} from ${groupName(rest)}`;
    announceTables();
    res.json({ ok: true, message: `${own.name} is on its own bill again` });
  });

  // Takeout works like a table without the table: a tab under the customer's name (or Takeout 1, 2… for the day), the
  // order goes to the kitchen and onto the tab, more can be added, and they pay when they pick it up. The tab is a
  // floor_tables row of kind 'takeout', never drawn on the floor map; it's listed once an order is on it and goes away
  // when it's paid. An empty one left over is cleared the next day.
  app.post('/api/takeout', requireRole(...SELLERS), (req, res) => {
    const customer = typeof req.body?.name === 'string' ? req.body.name.trim().replace(/\s+/g, ' ').slice(0, 24) : '';
    const [from] = dayRange(), now = new Date().toISOString();
    db.prepare(`UPDATE floor_tables SET active = 0 WHERE kind = 'takeout' AND active = 1 AND created_at < ?
      AND id NOT IN (SELECT table_id FROM orders WHERE table_id IS NOT NULL AND billed_out_at IS NULL AND status IN ('open', 'paid'))`).run(from);
    const taken = (n) => !!db.prepare('SELECT 1 FROM floor_tables WHERE active = 1 AND lower(name) = lower(?)').get(n);
    let name;
    if (customer) {
      name = `Takeout · ${customer}`;
      for (let i = 2; taken(name); i++) name = `Takeout · ${customer} (${i})`;
    } else {
      let n = db.prepare("SELECT COUNT(*) AS n FROM floor_tables WHERE kind = 'takeout' AND created_at >= ? AND name NOT LIKE 'Takeout ·%'").get(from).n + 1;
      while (taken(`Takeout ${n}`)) n++;
      name = `Takeout ${n}`;
    }
    const id = Number(db.prepare("INSERT INTO floor_tables (name, seats, x, y, w, h, active, created_at, kind) VALUES (?, 1, 0, 0, 0, 0, 1, ?, 'takeout')").run(name, now).lastInsertRowid);
    res.status(201).json({ id, name });
  });
}

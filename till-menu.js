// ---------- The cashier edits the menu ----------
// From the till, the cashier can add a menu item and change an existing item's price, each confirmed on screen and
// signed with their staff code (see staff-codes.js). Once the till sets an item's price (a new item or a change), the
// till can't change that price again for 48 hours. Every change alerts everyone with admin access.
export const COOLDOWN_HOURS = 48;

export function initTillMenu(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS till_menu_changes (
      id           INTEGER PRIMARY KEY,
      menu_item_id INTEGER NOT NULL,
      kind         TEXT    NOT NULL,           -- added | price
      item_name    TEXT    NOT NULL,
      category     TEXT    NOT NULL,
      old_cents    INTEGER,                    -- NULL for a new item
      new_cents    INTEGER NOT NULL,
      at           TEXT    NOT NULL,
      staff_id     INTEGER,
      staff_name   TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_till_menu_item ON till_menu_changes(menu_item_id, at);
    CREATE TABLE IF NOT EXISTS till_menu_seen (
      change_id INTEGER NOT NULL,
      reader    TEXT    NOT NULL,              -- 'main' or 's:<staff id>'
      PRIMARY KEY (change_id, reader)
    );
  `);
}

export function registerTillMenu({ app, db, requireRole, storeBroadcast, logActivity, money, menuItemProblem, menuDescriptionProblem }) {
  // When the till may next change this item's price, or null if it may now.
  function lockedUntil(menuItemId) {
    const last = db.prepare('SELECT MAX(at) AS at FROM till_menu_changes WHERE menu_item_id = ?').get(menuItemId)?.at;
    const until = last ? Date.parse(last) + COOLDOWN_HOURS * 3_600_000 : 0;
    return until > Date.now() ? new Date(until).toISOString() : null;
  }
  const load = (id) => db.prepare("SELECT * FROM menu_items WHERE id = ? AND active = 1 AND status = 'approved'").get(id);

  function record(req, item, kind, oldCents) {
    const id = Number(db.prepare(`INSERT INTO till_menu_changes (menu_item_id, kind, item_name, category, old_cents, new_cents, at, staff_id, staff_name) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(item.id, kind, item.name, item.category, oldCents, item.price_cents, new Date().toISOString(), req.staff?.id ?? null, req.staff?.name ?? null).lastInsertRowid);
    return db.prepare('SELECT * FROM till_menu_changes WHERE id = ?').get(id);
  }
  // Both writes of a change are saved together, or neither is.
  function save(write) {
    db.exec('SAVEPOINT till_menu');
    try { const out = write(); db.exec('RELEASE till_menu'); return out; }
    catch (e) { db.exec('ROLLBACK TO till_menu; RELEASE till_menu'); throw e; }
  }
  function announce(change) {
    storeBroadcast('admin').emit('menu.tillChanged', change);
    storeBroadcast(['pos', 'waiter', 'admin']).emit('menu.updated');
  }

  // The till's menu list: every item with its price and when the till may change it again. Items priced by weight
  // have no fixed price to change.
  app.get('/api/pos/menu', requireRole('pos'), (req, res) => {
    const items = db.prepare("SELECT id, name, category, price_cents, pricing_mode FROM menu_items WHERE active = 1 AND status = 'approved' ORDER BY category, name").all();
    res.json({ cooldownHours: COOLDOWN_HOURS, items: items.map((i) => ({ ...i, locked_until: lockedUntil(i.id) })) });
  });

  app.post('/api/pos/menu/items', requireRole('pos'), (req, res) => {
    const { name, category, priceCents, sendsToKitchen, description } = req.body ?? {};
    const problem = menuItemProblem({ name, category, priceCents }) ?? menuDescriptionProblem(description);
    if (problem) return res.status(400).json({ error: problem });
    const now = new Date().toISOString(), kitchen = sendsToKitchen !== false;
    const { item, change } = save(() => {
      const id = Number(db.prepare(`INSERT INTO menu_items (name, category, price_cents, sends_to_kitchen, prep_station, status, requested_by, requested_at, reviewed_at, description)
        VALUES (?, ?, ?, ?, ?, 'approved', ?, ?, ?, ?)`).run(name.trim(), category.trim(), priceCents, kitchen ? 1 : 0, kitchen ? 'kitchen' : 'none', req.role, now, now, description?.trim() || null).lastInsertRowid);
      const item = load(id);
      logActivity(req, 'menu.added', `Added ${item.name} (${item.category}) at ${money(item.price_cents)} from the till`);
      return { item, change: record(req, item, 'added', null) };
    });
    res.locals.codeDetail = `Added ${item.name} · ${money(item.price_cents)}`;
    announce(change);
    res.status(201).json({ ...item, locked_until: lockedUntil(item.id) });
  });

  app.post('/api/pos/menu/:id/price', requireRole('pos'), (req, res) => {
    const item = load(Number(req.params.id)), priceCents = req.body?.priceCents;
    if (!item) return res.status(404).json({ error: 'That item is no longer on the menu' });
    if (item.price_cents === 0) return res.status(400).json({ error: `${item.name} is priced when it’s weighed, so it has no fixed price to change` });
    if (!Number.isInteger(priceCents) || priceCents <= 0 || priceCents > 1_000_000) return res.status(400).json({ error: 'Enter a valid price' });
    if (priceCents === item.price_cents) return res.status(400).json({ error: `${item.name} is already ${money(priceCents)}` });
    const until = lockedUntil(item.id);
    if (until) {
      const hours = Math.ceil((Date.parse(until) - Date.now()) / 3_600_000);
      return res.status(409).json({ error: `${item.name}’s price was set from the till less than ${COOLDOWN_HOURS} hours ago. It can be changed again in ${hours} hour${hours === 1 ? '' : 's'}.`, locked_until: until });
    }
    const change = save(() => {
      db.prepare('UPDATE menu_items SET price_cents = ?, version = version + 1 WHERE id = ?').run(priceCents, item.id);
      logActivity(req, 'menu.edited', `Changed ${item.name}’s price from ${money(item.price_cents)} to ${money(priceCents)} from the till`);
      return record(req, { ...item, price_cents: priceCents }, 'price', item.price_cents);
    });
    res.locals.codeDetail = `${item.name} ${money(item.price_cents)} → ${money(priceCents)}`;
    announce(change);
    res.json({ ...load(item.id), locked_until: lockedUntil(item.id) });
  });

  // Everyone with admin access: the till's menu changes, newest first, and which ones this login hasn't seen.
  const readerOf = (req) => (req.staff ? `s:${req.staff.id}` : 'main');
  app.get('/api/admin/menu-changes', (req, res) => {
    const changes = db.prepare(`SELECT c.*, EXISTS (SELECT 1 FROM till_menu_seen s WHERE s.change_id = c.id AND s.reader = ?) AS seen
      FROM till_menu_changes c ORDER BY c.id DESC LIMIT 100`).all(readerOf(req)).map((c) => ({ ...c, seen: !!c.seen }));
    res.json({ changes, unseen: changes.filter((c) => !c.seen).length });
  });
  app.post('/api/admin/menu-changes/seen', (req, res) => {
    db.prepare('INSERT OR IGNORE INTO till_menu_seen (change_id, reader) SELECT id, ? FROM till_menu_changes').run(readerOf(req));
    res.json({ ok: true });
  });
}

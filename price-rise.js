// ---------- Scheduled menu price rise: 10% every 6 months ----------
// Off until the main owner picks a date in Tables & menu. On that date every fixed-price item goes up 10%, rounded up
// to the whole peso, and the next rise is set 6 months later. Everyone with admin access gets a pop-up; for 48 hours
// an owner can put the old prices back (items whose price was changed again since are left as they are).
export const RISE_PERCENT = 10;
export const REVERT_HOURS = 48;
// Never above ₱10,000: the till refuses a portion that costs more.
export const raised = (cents) => Math.max(cents, Math.min(1_000_000, Math.ceil((cents * (100 + RISE_PERCENT)) / 10_000) * 100));
export const addMonths = (date, months) => {
  const [y, m, d] = date.split('-').map(Number), total = y * 12 + (m - 1) + months, year = Math.floor(total / 12), month = total % 12 + 1;
  const day = Math.min(d, new Date(Date.UTC(year, month, 0)).getUTCDate());
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
};

export function initPriceRise(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS price_rises (
      id          INTEGER PRIMARY KEY,
      at          TEXT    NOT NULL,
      percent     REAL    NOT NULL,
      due_date    TEXT    NOT NULL,     -- the scheduled date it ran for (YYYY-MM-DD, Manila)
      reverted_at TEXT,
      reverted_by TEXT,
      kept_count  INTEGER               -- items left alone on revert because their price had changed since
    );
    CREATE TABLE IF NOT EXISTS price_rise_items (
      rise_id      INTEGER NOT NULL,
      menu_item_id INTEGER NOT NULL,
      name         TEXT    NOT NULL,
      category     TEXT    NOT NULL,
      old_cents    INTEGER NOT NULL,
      new_cents    INTEGER NOT NULL,
      PRIMARY KEY (rise_id, menu_item_id)
    );
    CREATE TABLE IF NOT EXISTS price_rise_seen (
      rise_id INTEGER NOT NULL,
      reader  TEXT    NOT NULL,
      PRIMARY KEY (rise_id, reader)
    );
  `);
}

export function registerPriceRise({ app, db, getSetting, setSetting, isDate, localDate, logActivity, storeBroadcast, inStore }) {
  const nextDue = () => getSetting('price_rise_next', '') || null;
  const announce = (id) => {
    storeBroadcast('admin').emit('menu.priceRise', { id });
    storeBroadcast(['pos', 'waiter', 'admin']).emit('menu.updated');
  };
  function transaction(write) {
    db.exec('BEGIN IMMEDIATE');
    try { const out = write(); db.exec('COMMIT'); return out; } catch (e) { db.exec('ROLLBACK'); throw e; }
  }

  // Runs the rise if it's due. Returns the rise id, or null.
  function riseIfDue(today = localDate()) {
    const due = nextDue();
    if (!due || today < due) return null;
    let next = addMonths(due, 6);
    while (next <= today) next = addMonths(next, 6); // the server was off for a long time: one rise, then back on schedule
    const id = transaction(() => {
      const items = db.prepare("SELECT id, name, category, price_cents FROM menu_items WHERE active = 1 AND status = 'approved' AND price_cents > 0").all();
      const id = Number(db.prepare('INSERT INTO price_rises (at, percent, due_date) VALUES (?, ?, ?)').run(new Date().toISOString(), RISE_PERCENT, due).lastInsertRowid);
      const save = db.prepare('INSERT INTO price_rise_items (rise_id, menu_item_id, name, category, old_cents, new_cents) VALUES (?, ?, ?, ?, ?, ?)');
      const update = db.prepare('UPDATE menu_items SET price_cents = ?, version = version + 1 WHERE id = ?');
      for (const i of items) { const to = raised(i.price_cents); update.run(to, i.id); save.run(id, i.id, i.name, i.category, i.price_cents, to); }
      setSetting('price_rise_next', next);
      logActivity({ role: 'admin', staff: { name: 'Scheduled price rise' } }, 'menu.price-rise', `Every fixed menu price went up ${RISE_PERCENT}% (${items.length} items). Next rise: ${next}.`);
      return id;
    });
    announce(id);
    return id;
  }
  const check = () => inStore(() => { try { riseIfDue(); } catch (e) { console.error('Price rise failed', e); } });
  setTimeout(check, 5_000).unref();
  setInterval(check, 15 * 60_000).unref();

  const readerOf = (req) => (req.staff ? `s:${req.staff.id}` : 'main');
  const mayRevert = (req) => !req.staff || req.staff.admin_role === 'owner';
  const revertUntil = (r) => new Date(Date.parse(r.at) + REVERT_HOURS * 3_600_000).toISOString();
  const shape = (r, req) => {
    const until = revertUntil(r);
    return { ...r, items: db.prepare('SELECT * FROM price_rise_items WHERE rise_id = ? ORDER BY category, name').all(r.id), revert_until: until,
      can_revert: !r.reverted_at && until > new Date().toISOString() && mayRevert(req),
      seen: !!db.prepare('SELECT 1 FROM price_rise_seen WHERE rise_id = ? AND reader = ?').get(r.id, readerOf(req)) };
  };

  // Everyone with admin access: the next rise, past rises, and the ones this login hasn't seen.
  app.get('/api/admin/price-rise', (req, res) => {
    const rises = db.prepare('SELECT * FROM price_rises ORDER BY id DESC LIMIT 12').all().map((r) => shape(r, req));
    res.json({ next: nextDue(), percent: RISE_PERCENT, revertHours: REVERT_HOURS, mayRevert: mayRevert(req), developer: !req.staff, rises });
  });
  app.post('/api/admin/price-rise/:id/seen', (req, res) => {
    db.prepare('INSERT OR IGNORE INTO price_rise_seen (rise_id, reader) VALUES (?, ?)').run(Number(req.params.id), readerOf(req));
    res.json({ ok: true });
  });
  // An owner, within 48 hours: back to the old prices.
  app.post('/api/admin/price-rise/:id/revert', (req, res) => {
    if (!mayRevert(req)) return res.status(403).json({ error: 'Only an owner can undo a price rise.' });
    const rise = db.prepare('SELECT * FROM price_rises WHERE id = ?').get(Number(req.params.id));
    if (!rise) return res.status(404).json({ error: 'Price rise not found' });
    if (rise.reverted_at) return res.status(409).json({ error: 'Those prices were already put back' });
    if (revertUntil(rise) <= new Date().toISOString()) return res.status(409).json({ error: `A price rise can only be undone within ${REVERT_HOURS} hours` });
    let back = 0, kept = 0;
    transaction(() => {
      const restore = db.prepare('UPDATE menu_items SET price_cents = ?, version = version + 1 WHERE id = ? AND price_cents = ?');
      for (const i of db.prepare('SELECT * FROM price_rise_items WHERE rise_id = ?').all(rise.id)) {
        if (restore.run(i.old_cents, i.menu_item_id, i.new_cents).changes) back += 1; else kept += 1;
      }
      db.prepare('UPDATE price_rises SET reverted_at = ?, reverted_by = ?, kept_count = ? WHERE id = ?').run(new Date().toISOString(), req.staff?.name ?? 'Owner', kept, rise.id);
      logActivity(req, 'menu.price-rise-undone', `Undid the ${rise.percent}% price rise of ${rise.due_date}: ${back} items back to their old price${kept ? `, ${kept} left as they were (changed since)` : ''}`);
    });
    announce(rise.id);
    res.json({ ok: true, back, kept });
  });
  // The main owner sets when the next rise happens (today runs it now), or turns the rises off with no date.
  app.put('/api/admin/price-rise/next', (req, res) => {
    if (req.staff) return res.status(403).json({ error: 'Only the main owner login can change when prices rise.' });
    const date = req.body?.date ?? null;
    if (date !== null && (!isDate(date) || date < localDate())) return res.status(400).json({ error: 'Choose today or a later date' });
    setSetting('price_rise_next', date ?? '');
    logActivity(req, 'menu.price-rise-scheduled', date ? `Next ${RISE_PERCENT}% price rise set for ${date}` : 'Turned off the scheduled price rises');
    const id = riseIfDue();
    res.json({ ok: true, next: nextDue(), rose: id });
  });
}

// ---------- Cashier shifts ----------
// When the morning cashier hands over, they tap End my shift: the till's shift figures go back to ₱0 for the next
// cashier. The Today panel still shows the whole day, and each shift's own report and orders; the owner sees the
// shift reports for any day. An order belongs to the shift in which it was ordered, even when the table pays later in
// the next shift. The money is counted apart (`collected`): it belongs to the shift that took it, so the cash there is
// what that cashier's drawer should hold, less the cash given back for receipts voided in the shift. The difference on
// a receipt changed after it was paid belongs to the shift that collected it or gave it back.
export function initCashierShifts(db) {
  // A shift runs from the previous end (or the start of the till's day, 5 in the morning) to its end; the one still
  // running has no row yet.
  db.exec(`
    CREATE TABLE IF NOT EXISTS shift_ends (
      id         INTEGER PRIMARY KEY,
      station    TEXT    NOT NULL,
      ended_at   TEXT    NOT NULL,
      staff_id   INTEGER,
      staff_name TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_shift_ends ON shift_ends(station, ended_at);
    -- A paid receipt changed later: what was collected (or given back, below 0) at that moment.
    CREATE TABLE IF NOT EXISTS paid_edits (
      id               INTEGER PRIMARY KEY,
      order_id         INTEGER NOT NULL,
      at               TEXT    NOT NULL,
      difference_cents INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_paid_edits ON paid_edits(at);
    CREATE INDEX IF NOT EXISTS idx_paid_edits_order ON paid_edits(order_id);
  `);
}

// Settling a bill moves created_at to the payment time; ordered_at keeps when it was ordered.
const AT = 'COALESCE(ordered_at, created_at)';
const manilaHour = (iso) => new Date(Date.parse(iso) + 8 * 3_600_000).getUTCHours();
// After midnight it's still the evening's shift.
const shiftName = (iso) => (manilaHour(iso) >= 5 && manilaHour(iso) < 15 ? 'Morning' : 'Afternoon');

export function registerCashierShifts({ app, db, requireRole, stationOf, attachItems, dayRange, localDate, isDate, money, logActivity, storeBroadcast }) {
  function shiftReport(date = localDate(), station = 'cashier') {
    const [from, to] = dayRange(date), today = date === localDate(), now = new Date().toISOString();
    const ends = db.prepare('SELECT * FROM shift_ends WHERE station = ? AND ended_at >= ? AND ended_at < ? ORDER BY ended_at').all(station, from, to);
    const find = db.prepare(`SELECT * FROM orders WHERE station = ? AND status IN ('paid', 'open', 'voided') AND ${AT} >= ? AND ${AT} < ? ORDER BY ${AT} DESC, id DESC`);
    const takings = db.prepare(`SELECT created_at, voided_at, status, COALESCE(payment_method, 'cash') AS method, total_cents,
      total_cents - COALESCE((SELECT SUM(difference_cents) FROM paid_edits WHERE order_id = orders.id), 0) AS paid_cents FROM orders WHERE station = ? AND status IN ('paid', 'voided')
      AND ((created_at >= ? AND created_at < ?) OR (voided_at >= ? AND voided_at < ?))`).all(station, from, to, from, to);
    const edits = db.prepare(`SELECT e.at, e.difference_cents, COALESCE(o.payment_method, 'cash') AS method FROM paid_edits e JOIN orders o ON o.id = e.order_id
      WHERE o.station = ? AND e.at >= ? AND e.at < ?`).all(station, from, to);
    const collected = (start, end) => {
      const sum = { cash_cents: 0, card_cents: 0, qr_cents: 0 }, within = (at) => at != null && at >= start && at < end;
      for (const o of takings) sum[`${o.method}_cents`] += (within(o.created_at) ? o.paid_cents : 0) - (o.status === 'voided' && within(o.voided_at) ? o.total_cents : 0);
      for (const e of edits) if (within(e.at)) sum[`${e.method}_cents`] += e.difference_cents;
      return sum;
    };
    const shifts = [];
    [from, ...ends.map((e) => e.ended_at)].forEach((start, i) => {
      const end = ends[i]?.ended_at ?? null;
      const orders = attachItems(find.all(station, start, end ?? to));
      const taken = collected(start, end ?? to);
      if (!end && !orders.length && !today && !Object.values(taken).some(Boolean)) return; // a day's last shift that nobody ended and nothing was sold in
      const paid = orders.filter((o) => o.status === 'paid'), voided = orders.filter((o) => o.status === 'voided');
      const sum = (list) => list.reduce((n, o) => n + o.total_cents, 0), by = (m) => sum(paid.filter((o) => (o.payment_method ?? 'cash') === m));
      const first = orders.at(-1);
      const s = {
        // The day's first shift runs from the start of the day; it's shown from its first order.
        start, opened_at: i === 0 && first ? first.ordered_at ?? first.created_at : start, end, current: today && !end, ended_by: ends[i]?.staff_name ?? null,
        cashiers: [...new Set(orders.map((o) => o.staff_name).filter(Boolean))], // who took the orders
        revenue_cents: sum(paid), cash_cents: by('cash'), card_cents: by('card'), qr_cents: by('qr'), order_count: paid.length,
        void_count: voided.length, void_cents: sum(voided), open_cents: sum(orders.filter((o) => o.status === 'open')), collected: taken, orders,
      };
      s.minutes = Math.max(0, Math.round((Date.parse(end ?? (today ? now : to)) - Date.parse(s.opened_at)) / 60000));
      const name = shiftName(s.opened_at), same = shifts.filter((x) => x.name.startsWith(name)).length;
      s.name = same ? `${name} (${same + 1})` : name;
      shifts.push(s);
    });
    const total = (k) => shifts.reduce((n, s) => n + s[k], 0);
    return { date, today, shifts, day: Object.fromEntries(['revenue_cents', 'cash_cents', 'card_cents', 'qr_cents', 'order_count', 'void_count', 'void_cents'].map((k) => [k, total(k)])) };
  }

  app.get('/api/pos/shifts', requireRole('pos'), (req, res) => res.json(shiftReport(localDate(), stationOf(req, req.query.station))));
  app.post('/api/pos/shifts/end', requireRole('pos'), (req, res) => {
    const station = stationOf(req), last = db.prepare('SELECT ended_at FROM shift_ends WHERE station = ? ORDER BY ended_at DESC LIMIT 1').get(station);
    if (last && Date.now() - Date.parse(last.ended_at) < 60_000) return res.status(409).json({ error: 'A shift was just ended. The new shift has already started.' });
    const ended = shiftReport(localDate(), station).shifts.at(-1), now = new Date().toISOString();
    db.prepare('INSERT INTO shift_ends (station, ended_at, staff_id, staff_name) VALUES (?, ?, ?, ?)').run(station, now, req.staff?.id ?? null, req.staff?.name ?? null);
    logActivity(req, 'shift.ended', `${req.staff?.name ?? 'The cashier'} ended the ${ended.name.toLowerCase()} shift: ${money(ended.revenue_cents)} from ${ended.order_count} order${ended.order_count === 1 ? '' : 's'} (cash ${money(ended.cash_cents)}, card ${money(ended.card_cents)}, QR ${money(ended.qr_cents)}); money taken during the shift: cash ${money(ended.collected.cash_cents)}, card ${money(ended.collected.card_cents)}, QR ${money(ended.collected.qr_cents)}`);
    res.locals.codeDetail = `Ended shift · ${money(ended.revenue_cents)}`;
    storeBroadcast(['pos', 'waiter', 'admin']).emit('shift.ended');
    res.status(201).json({ ended: { ...ended, end: now, current: false, orders: undefined } });
  });
  // After midnight, today's date still means the evening being served.
  app.get('/api/admin/shift-reports', (req, res) => res.json(shiftReport(isDate(req.query.date) && req.query.date < localDate() ? req.query.date : localDate())));
  return { shiftReport };
}

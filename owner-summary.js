import { timingSafeEqual, createHash } from 'node:crypto';

// The owner's panel at Café Ambiente (a separate app and database) shows RaiRock's day next to its own. It reads this
// address and the day-by-day totals under it with a secret key. Totals only: no orders, names or codes, and nothing can be changed through it.
// Without OWNER_SUMMARY_TOKEN the address doesn't exist.
const hash = (text) => createHash('sha256').update(text).digest();
export function registerOwnerSummary({ app, db, token, dayReport, dayRange, localDate, isDate, diningTables, inventoryItems }) {
  if (!token) return;
  if (token.length < 32) { console.warn('OWNER_SUMMARY_TOKEN must be at least 32 characters. The owner summary is off.'); return; }
  const expected = hash(`Bearer ${token}`);
  const keyOnly = (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    if (!timingSafeEqual(hash(req.get('authorization') ?? ''), expected)) return res.status(401).json({ error: 'Key required' });
    next();
  };
  // Sales and voids of each day in a range, counted as the admin's daily history counts them. Quiet days are left
  // out. `since` is the day of the first order on record, so the panel can tell "no sales" from "not recorded yet".
  app.get('/api/owner-summary/days', keyOnly, (req, res) => {
    const { from, to } = req.query;
    if (!isDate(from) || !isDate(to) || from > to || Date.parse(to) - Date.parse(from) > 366 * 86400000) return res.status(400).json({ error: 'Choose a from and to date, a year apart at most' });
    const days = new Map();
    for (const o of db.prepare("SELECT created_at, status, total_cents FROM orders WHERE status IN ('paid','voided') AND created_at >= ? AND created_at < ?").iterate(dayRange(from)[0], dayRange(to)[1])) {
      const date = localDate(new Date(o.created_at)), day = days.get(date) ?? { date, order_count: 0, gross_cents: 0, void_count: 0, void_cents: 0 };
      if (o.status === 'paid') { day.order_count++; day.gross_cents += o.total_cents; } else { day.void_count++; day.void_cents += o.total_cents; }
      days.set(date, day);
    }
    const first = db.prepare("SELECT MIN(created_at) AS at FROM orders WHERE status IN ('paid','voided')").get().at;
    res.json({ from, to, since: first ? localDate(new Date(first)) : null, days: [...days.values()].sort((a, b) => a.date.localeCompare(b.date)) });
  });
  app.get('/api/owner-summary', keyOnly, (req, res) => {
    const { date, summary, topItems } = dayReport();
    // Everything still to be paid, table or takeout, whichever day it was ordered.
    const unpaid = db.prepare("SELECT COUNT(*) AS orders, COALESCE(SUM(total_cents), 0) AS total_cents FROM orders WHERE status = 'open'").get();
    const tables = diningTables().filter((t) => t.kind !== 'takeout'), low = inventoryItems().filter((i) => i.low);
    res.json({
      store: 'RaiRock Seafoods', date, at: new Date().toISOString(), summary, unpaid,
      tables: { total: tables.length, occupied: tables.filter((t) => t.party).length },
      low_stock: { count: low.length, names: low.slice(0, 5).map((i) => i.name) },
      top_items: topItems.slice(0, 5),
    });
  });
}

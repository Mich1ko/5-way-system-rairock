import { timingSafeEqual, createHash } from 'node:crypto';

// The owner's panel at Café Ambiente (a separate app and database) shows RaiRock's day next to its own. It reads this
// one address with a secret key. Totals only: no orders, names or codes, and nothing can be changed through it.
// Without OWNER_SUMMARY_TOKEN the address doesn't exist.
const hash = (text) => createHash('sha256').update(text).digest();
export function registerOwnerSummary({ app, db, token, dayReport, diningTables, inventoryItems }) {
  if (!token) return;
  if (token.length < 32) { console.warn('OWNER_SUMMARY_TOKEN must be at least 32 characters. The owner summary is off.'); return; }
  const expected = hash(`Bearer ${token}`);
  app.get('/api/owner-summary', (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (!timingSafeEqual(hash(req.get('authorization') ?? ''), expected)) return res.status(401).json({ error: 'Key required' });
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

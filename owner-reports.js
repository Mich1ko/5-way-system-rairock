import fs from 'node:fs';
import path from 'node:path';
import { PAYMENT_METHODS } from './payment.js';
import { inParts } from './kpi-report.js';

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const STOCK_WORDS = { added: 'Added to stock', count: 'Counted', received: 'Received', used: 'Used', waste: 'Wasted', edited: 'Settings changed', archived: 'Stopped tracking', threshold: 'Reorder level changed', house: 'On the house' };
const paidBy = (method) => PAYMENT_METHODS[method ?? 'cash'] ?? method ?? 'Cash';
const amount = (n) => Math.round(n * 1000) / 1000;

// The owner's reports: who did what (Activity history), the sales of any range of days (Excel / print),
// and Reset statistics.
export function registerOwnerReports({ app, db, requireRole, matchesSecret, logActivity, storeBroadcast, receiptLabel, dayRange, localDate, isDate, money, DATA_DIR, portionLabel }) {
  const owner = requireRole('admin');
  const clock = (iso) => { if (!iso) return ''; const d = new Date(iso); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };

  // Every order rung up (and by whom), every bill, table, menu and staff change from the activity log, and
  // every stock movement made by hand, newest first, going back `days`. Stock taken by sales is left out:
  // it would only repeat the orders.
  app.get('/api/admin/activity', owner, (req, res) => {
    const days = Math.min(Math.max(Number.parseInt(req.query.days, 10) || 30, 1), 366);
    const since = new Date(Date.now() - days * 86_400_000).toISOString();
    const entries = [];
    for (const l of db.prepare('SELECT at, actor, actor_name, action, message FROM activity_log WHERE at >= ?').all(since))
      entries.push({ at: l.at, who: l.actor_name ?? actorName(l.actor), action: l.action, what: l.message });
    for (const o of db.prepare("SELECT * FROM orders WHERE COALESCE(ordered_at, created_at) >= ?").all(since))
      entries.push({ at: o.ordered_at ?? o.created_at, who: o.staff_name ?? 'Shared tablet login', action: 'order',
        what: `Order #${receiptLabel(o)} · ${money(o.total_cents)}${o.table_name ? ` · ${o.table_name}` : ' · Takeout'}${o.status === 'open' ? ' · unpaid' : o.status === 'voided' ? ' · VOIDED' : o.status === 'cancelled' ? ' · CANCELLED, never paid' : ` · paid by ${paidBy(o.payment_method)}${o.payment_reference ? ` (ref ${o.payment_reference})` : ''}`}${o.billed_by_name ? ` · billed out by ${o.billed_by_name}` : ''}` });
    for (const m of db.prepare("SELECT l.at, l.actor, l.actor_name, l.kind, l.change, l.quantity_after, l.note, i.name, i.unit FROM inventory_log l JOIN inventory_items i ON i.id = l.item_id WHERE l.at >= ? AND l.order_id IS NULL AND l.kind IN ('added','count','received','used','waste','edited','archived','threshold','house')").all(since))
      entries.push({ at: m.at, who: m.actor_name ?? actorName(m.actor), action: `stock.${m.kind}`,
        what: `${STOCK_WORDS[m.kind] ?? m.kind} ${m.name}: ${m.change > 0 ? '+' : ''}${amount(m.change)} ${m.unit} → now ${amount(m.quantity_after)} ${m.unit}${m.note ? ` · ${m.note}` : ''}` });
    entries.sort((a, b) => b.at.localeCompare(a.at));
    res.json({ days, entries: entries.slice(0, 3000) });
  });

  // Every order in a range of days with its day, hour, time, items, total, guests and payment, plus totals.
  app.get('/api/admin/sales-report', owner, (req, res, next) => { salesReport(req, res).catch(next); });
  async function salesReport(req, res) {
    const { from, to } = req.query;
    if (!isDate(from) || !isDate(to) || from > to) return res.status(400).json({ error: 'Choose a From and Through date' });
    if ((Date.parse(to) - Date.parse(from)) / 86400000 > 366) return res.status(400).json({ error: 'Choose a year or less' });
    const [start] = dayRange(from), [, end] = dayRange(to);
    const rowsOf = db.prepare("SELECT * FROM orders WHERE status IN ('paid','open','voided') AND created_at >= ? AND created_at < ? ORDER BY created_at, id");
    const linesOf = db.prepare(
      `SELECT oi.*, m.category FROM order_items oi JOIN orders o ON o.id = oi.order_id LEFT JOIN menu_items m ON m.id = oi.menu_item_id
        WHERE o.status IN ('paid','open','voided') AND o.created_at >= ? AND o.created_at < ? AND oi.qty > 0 ORDER BY oi.id`);
    const party = new Map(), itemsOf = new Map(), orders = []; // `party`: one that ordered three times is still one party
    const read = (o) => {
      const at = new Date(o.created_at), lines = itemsOf.get(o.id);
      let discount = null; try { discount = JSON.parse(o.discount_json ?? 'null'); } catch { /* none */ }
      const row = {
        order: receiptLabel(o), status: o.status, date: localDate(at), day: WEEKDAYS[at.getDay()],
        hour: `${String(at.getHours()).padStart(2, '0')}:00`, time: clock(o.ordered_at ?? o.created_at),
        table: o.table_name ?? 'Takeout', guests: o.guests ?? null, customer: o.customer_tag === 'vip' ? 'VIP' : o.customer_tag === 'repeat' ? 'Repeat' : '',
        items: lines.map((i) => ({ name: portionLabel(i), category: i.category ?? '', qty: i.qty, unit_price_cents: i.unit_price_cents, note: i.note ?? '' })),
        item_count: lines.reduce((n, i) => n + i.qty, 0),
        subtotal_cents: o.subtotal_cents, discount_cents: o.discount_cents ?? 0, discount: discount?.label ?? (o.discount_cents ? 'Discount' : ''),
        tax_cents: o.tax_cents, total_cents: o.total_cents, cash_cents: o.cash_tendered_cents, change_cents: o.change_cents,
        paid_by: o.status === 'paid' ? paidBy(o.payment_method) : '', reference: o.payment_reference ?? '',
        paid_time: o.status === 'paid' ? clock(o.created_at) : '', staff: o.staff_name ?? '', billed_by: o.billed_by_name ?? '',
        edits: o.edit_count ?? 0, void_reason: o.status === 'voided' ? o.void_reason ?? '' : '',
      };
      party.set(row, o.table_id != null && o.seated_at ? `${o.table_id}|${o.seated_at}` : `order ${o.id}`);
      return row;
    };
    for await (const part of inParts(Date.parse(start), Date.parse(end))) {
      const rows = rowsOf.all(...part); itemsOf.clear();
      for (const o of rows) itemsOf.set(o.id, []);
      for (const i of linesOf.all(...part)) itemsOf.get(i.order_id)?.push(i);
      for (const o of rows) orders.push(read(o));
    }
    const guests = (list) => { const most = new Map(); for (const o of list) if (o.guests) most.set(party.get(o), Math.max(most.get(party.get(o)) ?? 0, o.guests)); return [...most.values()].reduce((n, g) => n + g, 0); };
    const paid = orders.filter((o) => o.status === 'paid');
    const add = (list) => ({ orders: list.length, guests: guests(list), items: list.reduce((n, o) => n + o.item_count, 0),
      gross_cents: list.reduce((n, o) => n + o.total_cents, 0), net_cents: list.reduce((n, o) => n + o.subtotal_cents - o.discount_cents, 0),
      discount_cents: list.reduce((n, o) => n + o.discount_cents, 0), tax_cents: list.reduce((n, o) => n + o.tax_cents, 0) });
    const group = (key) => [...Map.groupBy(paid, (o) => o[key])].sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, list]) => ({ [key]: k, ...add(list) }));
    const best = new Map();
    for (const o of paid) for (const i of o.items) {
      const b = best.get(i.name) ?? { name: i.name, category: i.category, qty: 0, revenue_cents: 0 };
      b.qty += i.qty; b.revenue_cents += i.qty * i.unit_price_cents; best.set(i.name, b);
    }
    const voided = orders.filter((o) => o.status === 'voided'), total = add(paid);
    res.json({
      from, to,
      summary: { ...total, average_order_cents: paid.length ? Math.round(total.gross_cents / paid.length) : 0,
        cash_cents: add(paid.filter((o) => o.paid_by === 'Cash')).gross_cents, card_cents: add(paid.filter((o) => o.paid_by === 'Card')).gross_cents,
        qr_cents: add(paid.filter((o) => o.paid_by === PAYMENT_METHODS.qr)).gross_cents,
        voided: voided.length, voided_cents: voided.reduce((n, o) => n + o.total_cents, 0), unpaid: orders.filter((o) => o.status === 'open').length,
        edited: orders.filter((o) => o.edits).length },
      byDay: group('date').map((d) => ({ ...d, day: WEEKDAYS[new Date(`${d.date}T12:00:00`).getDay()] })), byHour: group('hour'),
      bestSellers: [...best.values()].sort((a, b) => b.qty - a.qty || b.revenue_cents - a.revenue_cents),
      orders,
    });
  }

  // Owner, with the owner password: sets the sales statistics back to zero. Clears every order and its items,
  // payments, print records and the activity log, so the dashboard, reports and order numbers start again.
  // The menu, tables, stock balances and history, staff and settings stay. A copy of the whole database is
  // saved first in rairock-backups next to the database, and the reset itself is logged.
  const resetFailures = new Map();
  app.post('/api/admin/reset-statistics', owner, (req, res) => {
    const key = `${req.store}|${req.ip}`, failure = resetFailures.get(key);
    if (failure?.lockedUntil > Date.now()) return res.status(429).json({ error: 'Too many wrong passwords. Try again in a few minutes.' });
    if (!matchesSecret('admin', req.body?.password)) {
      const count = (failure?.count ?? 0) + 1;
      resetFailures.set(key, count >= 5 ? { count: 0, lockedUntil: Date.now() + 5 * 60_000 } : { count });
      return res.status(401).json({ error: 'Wrong owner password' });
    }
    resetFailures.delete(key);
    const dir = path.join(DATA_DIR, 'rairock-backups');
    fs.mkdirSync(dir, { recursive: true });
    const backup = `reset-${new Date().toISOString().replace(/[:.]/g, '-')}.db`;
    db.exec(`VACUUM INTO '${path.join(dir, backup).replaceAll("'", "''")}'`);
    const orders = db.prepare('SELECT COUNT(*) AS n FROM orders').get().n;
    const tables = new Set(db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((t) => t.name));
    // Rows that point at an order go first, then the orders themselves.
    const linked = [...tables].filter((t) => db.prepare(`PRAGMA foreign_key_list(${t})`).all().some((f) => ['orders', 'order_items'].includes(f.table)) && !['order_items'].includes(t));
    const clear = [...linked, 'table_bill_payments', 'station_prints', 'print_jobs', 'shift_ends', 'paid_edits', 'pin_log', 'table_moves', 'house_answers', 'house_orders', 'inventory_order_tracking', 'inventory_line_usage', 'inventory_line_capture',
      'dining_visits', 'dining_operations', 'business_reversals', 'order_items', 'orders', 'activity_log'].filter((t, n, all) => tables.has(t) && all.indexOf(t) === n);
    db.exec('BEGIN IMMEDIATE');
    try {
      for (const table of clear) db.exec(`DELETE FROM ${table}`);
      // Stock history stays, but no longer points at order numbers that will be given out again.
      if (db.prepare('PRAGMA table_info(inventory_log)').all().some((c) => c.name === 'order_id')) db.exec('UPDATE inventory_log SET order_id = NULL WHERE order_id IS NOT NULL');
      // Weighed pieces stay sold, but a new order with an old order's number mustn't claim them; and a new order never
      // gets an old one's saved answer.
      if (tables.has('stock_pieces')) db.exec('UPDATE stock_pieces SET order_id = NULL, line_id = NULL WHERE order_id IS NOT NULL');
      if (tables.has('inventory_operations')) db.exec("DELETE FROM inventory_operations WHERE id LIKE 'order:%'");
      // Every table is free from now on: an order still waiting on a tablet from before the reset doesn't open one again.
      if (tables.has('floor_tables') && db.prepare('PRAGMA table_info(floor_tables)').all().some((c) => c.name === 'freed_at')) db.prepare("UPDATE floor_tables SET bill_requested_at = NULL, bill_request_method = NULL, bill_requested_by = NULL, join_group = NULL, freed_at = ?, active = CASE WHEN kind = 'takeout' THEN 0 ELSE active END").run(new Date().toISOString());
      logActivity(req, 'statistics.reset', `Reset sales statistics to zero (${orders} orders cleared; copy saved as ${backup})`);
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
    for (const event of ['tables.updated', 'order.updated', 'dining.updated', 'shift.ended', 'requests.updated', 'house.updated']) storeBroadcast(['pos', 'waiter', 'kitchen', 'admin']).emit(event, {});
    res.json({ ok: true, cleared: orders, backup });
  });
}

function actorName(role) {
  return ({ admin: 'Owner', pos: 'Cashier tablet', waiter: 'Waiter tablet', kitchen: 'Kitchen', inventory: 'Inventory tablet' })[role] ?? role;
}

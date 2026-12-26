import { preparationStation, isDrink } from './preparation.js';

const DAY = 86400000, MANILA = 8 * 3600000;
const manilaDate = ms => new Date(ms + MANILA).toISOString().slice(0, 10);

// A whole-day Asia/Manila range, with the equally long period just before it for comparison.
export function manilaRange(from, to) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to) || from > to) return null;
  const start = Date.parse(from + 'T00:00:00+08:00'), end = Date.parse(to + 'T00:00:00+08:00') + DAY, days = (end - start) / DAY;
  if (!Number.isInteger(days) || days < 1 || days > 366 || manilaDate(start) !== from || manilaDate(end - DAY) !== to) return null;
  return { start, end, days, previousStart: start - days * DAY, previousFrom: manilaDate(start - days * DAY), previousTo: manilaDate(start - DAY) };
}

// A long range read ten days at a time, letting the till's own requests in between: the server does one thing at a time,
// and a year of sales takes it seconds.
export async function* inParts(start, end) {
  for (let from = start; from < end; from += 10 * DAY) {
    if (from > start) await new Promise(resolve => setTimeout(resolve, 5));
    yield [new Date(from).toISOString(), new Date(Math.min(end, from + 10 * DAY)).toISOString()];
  }
}

const discountLabel = json => {
  const discount = JSON.parse(json ?? 'null');
  return discount?.label || 'Other discount';
};

function summarize(orders) {
  const paid = orders.filter(o => o.status === 'paid'), voided = orders.filter(o => o.status === 'voided');
  const sum = (rows, field) => rows.reduce((n, o) => n + (o[field] ?? 0), 0);
  const receipts = paid.length, gross = sum(paid, 'total_cents'), discounts = sum(paid, 'discount_cents');
  return {
    receipts, gross_cents: gross, net_sales_cents: sum(paid, 'subtotal_cents') - discounts, discount_cents: discounts, tax_cents: sum(paid, 'tax_cents'),
    average_receipt_cents: receipts ? Math.round(gross / receipts) : null,
    discounted_receipts: paid.filter(o => o.discount_cents > 0).length,
    void_count: voided.length, void_cents: sum(voided, 'total_cents'),
    table_receipts: paid.filter(o => o.table_id != null).length,
    counter_receipts: paid.filter(o => o.table_id == null && o.station !== 'barista').length,
    barista_receipts: paid.filter(o => o.station === 'barista').length,
    payments: Object.fromEntries(['cash', 'card', 'qr'].map(method => { const rows = paid.filter(o => (o.payment_method ?? 'cash') === method); return [method, { receipts: rows.length, gross_cents: sum(rows, 'total_cents') }]; })),
  };
}

// Whole-business performance for a date range: every till, tables and takeout alike.
// Sales are dated by when the receipt was rung up, as on the daily sales report.
export async function kpiReport(db, range) {
  const { start, end, days, previousStart } = range;
  const iso = ms => new Date(ms).toISOString();
  const orders = [], read = db.prepare("SELECT id, status, created_at, station, CASE WHEN table_id IN (SELECT id FROM floor_tables WHERE kind = 'takeout') THEN NULL ELSE table_id END AS table_id, payment_method, subtotal_cents, discount_cents, tax_cents, total_cents, discount_json FROM orders WHERE status IN ('paid','voided') AND created_at >= ? AND created_at < ? ORDER BY created_at");
  for await (const part of inParts(previousStart, end)) for (const o of read.all(...part)) orders.push({ ...o, at: Date.parse(o.created_at) });
  const current = orders.filter(o => o.at >= start), previous = orders.filter(o => o.at < start);

  const byDay = Array.from({ length: days }, () => []);
  for (const o of current) byDay[Math.floor((o.at - start) / DAY)].push(o);
  const daily = byDay.map((rows, i) => ({ date: manilaDate(start + i * DAY), ...summarize(rows) }));

  // Weekday (0 = Sunday) by hour, Manila time.
  const heatmap = Array.from({ length: 7 }, () => Array.from({ length: 24 }, () => ({ receipts: 0, net_sales_cents: 0 })));
  const discounts = {};
  for (const o of current) {
    if (o.status !== 'paid') continue;
    const local = new Date(o.at + MANILA), cell = heatmap[local.getUTCDay()][local.getUTCHours()];
    cell.receipts++; cell.net_sales_cents += o.subtotal_cents - (o.discount_cents ?? 0);
    if (o.discount_cents > 0) { const row = discounts[discountLabel(o.discount_json)] ??= { receipts: 0, discount_cents: 0 }; row.receipts++; row.discount_cents += o.discount_cents; }
  }

  const sold = db.prepare(`SELECT oi.menu_item_id, MAX(oi.name) AS name, COALESCE(MAX(m.category), 'Other') AS category, MAX(oi.prep_station) AS prep_station,
      MAX(oi.sends_to_kitchen) AS sends_to_kitchen, SUM(oi.qty) AS qty, SUM(oi.qty * oi.unit_price_cents) AS revenue_cents
    FROM order_items oi JOIN orders o ON o.id = oi.order_id LEFT JOIN menu_items m ON m.id = oi.menu_item_id
    WHERE o.status = 'paid' AND o.created_at >= ? AND o.created_at < ? AND oi.qty > 0
    GROUP BY oi.menu_item_id`), dishes = new Map();
  const later = (a, b) => a == null || b != null && b > a ? b : a; // as MAX does over the whole range
  for await (const part of inParts(start, end)) for (const l of sold.all(...part)) {
    const all = dishes.get(l.menu_item_id);
    if (!all) { dishes.set(l.menu_item_id, l); continue; }
    all.qty += l.qty; all.revenue_cents += l.revenue_cents;
    for (const key of ['name', 'prep_station', 'sends_to_kitchen']) all[key] = later(all[key], l[key]);
  }
  const lines = [...dishes.values()];
  const group = key => Object.values(lines.reduce((all, line) => {
    const name = key(line), row = all[name] ??= { name, qty: 0, revenue_cents: 0 };
    row.qty += line.qty; row.revenue_cents += line.revenue_cents; return all;
  }, {})).sort((a, b) => b.revenue_cents - a.revenue_cents || a.name.localeCompare(b.name));
  // Kitchen food vs drinks the waiter serves from the bar (including the retired barista station).
  const stationName = line => preparationStation(line) === 'kitchen' ? 'Kitchen' : isDrink(line) ? 'Bar / drinks' : 'No preparation';

  return {
    ...summarize(current), previous: summarize(previous), daily, heatmap,
    discounts: Object.entries(discounts).map(([label, row]) => ({ label, ...row })).sort((a, b) => b.discount_cents - a.discount_cents),
    topItems: lines.map(({ name, qty, revenue_cents }) => ({ name, qty, revenue_cents })),
    stations: group(stationName),
    categories: group(line => line.category),
  };
}

export function registerKpiReport({ app, db, requireRole }) {
  app.get('/api/admin/kpi', requireRole('admin'), (req, res, next) => {
    const from = String(req.query.from ?? ''), to = String(req.query.to ?? ''), range = manilaRange(from, to);
    if (!range) return res.status(400).json({ error: 'Choose a range of up to 366 days' });
    kpiReport(db, range).then(report => res.json({ from, to, previousFrom: range.previousFrom, previousTo: range.previousTo, ...report })).catch(next);
  });
}

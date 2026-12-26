// ---------- Inventory in detail ----------
// For the inventory office, the inspector, the cashier and the owner: per item, what was used and how fast, what's
// left in days, what was received and what it cost, what was wasted, and how counts compared with what the system
// expected. All from inventory_log: change is + for stock in, − for stock out; a count's change is counted − expected.
const OUT = ['sold', 'returned', 'used', 'prep', 'house', 'cancelled_waste']; // selling (returns put it back), using up, prepping portions, on the house
const DAY_MS = 86_400_000;
const round = (n) => Math.round(n * 1000) / 1000;
const clamp = (v, lo, hi, d) => { const n = Number(v); return v !== undefined && Number.isFinite(n) ? Math.min(hi, Math.max(lo, Math.round(n))) : d; };
const cents = (qty, cost) => (cost == null ? null : Math.round(qty * cost));

export function registerInventoryInsights({ app, db, localDate }) {
  function usedIn() {
    const map = new Map();
    for (const r of db.prepare("SELECT r.inventory_item_id AS id, m.name FROM menu_recipes r JOIN menu_items m ON m.id = r.menu_item_id WHERE m.active = 1 AND m.status = 'approved' ORDER BY lower(m.name)").all()) {
      if (!map.has(r.id)) map.set(r.id, []);
      map.get(r.id).push(r.name);
    }
    for (const r of db.prepare('SELECT p.ingredient_id AS id, i.name FROM prep_recipes p JOIN inventory_items i ON i.id = p.portion_id WHERE i.active = 1 ORDER BY lower(i.name)').all()) {
      if (!map.has(r.id)) map.set(r.id, []);
      map.get(r.id).push(`${r.name} (prep)`);
    }
    return map;
  }

  function inventoryInsights(days = 30, cover = 7) {
    const since = new Date(Date.now() - days * DAY_MS).toISOString(), sums = new Map();
    for (const r of db.prepare('SELECT item_id, kind, SUM(change) AS total, SUM(waste_quantity) AS waste, COUNT(*) AS n FROM inventory_log WHERE at >= ? GROUP BY +item_id, kind').all(since)) {
      if (!sums.has(r.item_id)) sums.set(r.item_id, {});
      sums.get(r.item_id)[r.kind] = { total: r.total ?? 0, waste: r.waste ?? 0, n: r.n };
    }
    const counts = db.prepare(
      `SELECT l.id, l.item_id, l.at, l.actor_name, l.actor, l.change, l.quantity_after, l.note, i.name, i.unit, i.cost_cents
         FROM inventory_log l JOIN inventory_items i ON i.id = l.item_id
        WHERE l.kind = 'count' AND l.at >= ? AND i.active = 1 ORDER BY l.id DESC`
    ).all(since).map((c) => ({ ...c, counted: c.quantity_after, expected: round(c.quantity_after - c.change), variance: round(c.change), variance_cents: cents(c.change, c.cost_cents) }));
    const lastCount = new Map(db.prepare("SELECT item_id, MAX(at) AS at FROM inventory_log WHERE kind = 'count' GROUP BY item_id").all().map((c) => [c.item_id, c.at]));
    const dishes = usedIn();

    const items = db.prepare('SELECT * FROM inventory_items WHERE active = 1 ORDER BY lower(name)').all().map((i) => {
      const s = sums.get(i.id) ?? {}, sum = (k) => s[k]?.total ?? 0;
      // Food already cooked for a cancelled order left stock as a sale; it's counted as waste, not as used.
      const cooked = OUT.reduce((t, k) => t + (s[k]?.waste ?? 0), 0), wasted = round((s.waste?.waste ?? 0) + cooked);
      const used = Math.max(0, round(-OUT.reduce((t, k) => t + sum(k), 0) - cooked)), perDay = used / days;
      const received = round(sum('received')), variance = round(sum('count')), low = i.quantity < i.threshold;
      const toBuy = perDay > 0 || low ? Math.max(0, round(perDay * cover + i.threshold - i.quantity)) : 0;
      return {
        id: i.id, version: i.version, name: i.name, unit: i.unit, section: i.category, quantity: i.quantity, threshold: i.threshold, low,
        cost_cents: i.cost_cents ?? null, value_cents: cents(Math.max(0, i.quantity), i.cost_cents), used_in: dishes.get(i.id) ?? [], updated_at: i.updated_at, updated_by: i.updated_by,
        used, wasted, per_day: round(perDay), days_left: perDay > 0 ? Math.max(0, Math.round((i.quantity / perDay) * 10) / 10) : null,
        received, deliveries: s.received?.n ?? 0, spent_cents: cents(received, i.cost_cents), wasted_cents: cents(wasted, i.cost_cents),
        counts: s.count?.n ?? 0, variance, variance_cents: cents(variance, i.cost_cents), last_count: lastCount.get(i.id) ?? null,
        to_buy: toBuy, to_buy_cents: cents(toBuy, i.cost_cents),
      };
    });
    const total = (k) => items.reduce((t, i) => t + (i[k] ?? 0), 0);
    return {
      days, cover, since,
      totals: {
        items: items.length, low: items.filter((i) => i.low).length, value_cents: total('value_cents'), spent_cents: total('spent_cents'),
        wasted_cents: total('wasted_cents'), variance_cents: total('variance_cents'), to_buy_cents: total('to_buy_cents'),
        to_buy: items.filter((i) => i.to_buy > 0).length, no_cost: items.filter((i) => i.cost_cents == null).length,
        running_out: items.filter((i) => i.days_left != null && i.days_left < cover).length,
      },
      items, counts,
    };
  }

  // One item: day by day, what came in and went out and where it ended, plus every change.
  function itemInsights(id, days = 30) {
    const item = db.prepare('SELECT * FROM inventory_items WHERE id = ? AND active = 1').get(id);
    if (!item) return null;
    const since = new Date(Date.now() - days * DAY_MS).toISOString();
    const log = db.prepare('SELECT * FROM inventory_log WHERE item_id = ? AND at >= ? ORDER BY id').all(id, since);
    const before = db.prepare('SELECT quantity_after FROM inventory_log WHERE item_id = ? AND at < ? ORDER BY id DESC LIMIT 1').get(id, since);
    let level = before?.quantity_after ?? (log.length ? round(log[0].quantity_after - log[0].change) : item.quantity);
    const byDay = new Map(), series = [];
    for (const l of log) {
      const d = localDate(new Date(l.at));
      if (!byDay.has(d)) byDay.set(d, { in: 0, out: 0, wasted: 0, variance: 0, end: 0 });
      const day = byDay.get(d), waste = l.waste_quantity ?? 0;
      day.wasted += waste;
      if (l.kind === 'count') day.variance += l.change;
      else if (OUT.includes(l.kind)) day.out -= l.change + waste;
      else if (l.change > 0) day.in += l.change;
      day.end = l.quantity_after;
    }
    for (let n = days - 1; n >= 0; n--) {
      const date = localDate(new Date(Date.now() - n * DAY_MS)), day = byDay.get(date);
      if (day) level = day.end;
      series.push({ date, in: round(day?.in ?? 0), out: round(day?.out ?? 0), wasted: round(day?.wasted ?? 0), variance: round(day?.variance ?? 0), level: round(level) });
    }
    return { item: { ...item, low: item.quantity < item.threshold }, days, series, log: log.reverse() };
  }

  app.get('/api/inventory/insights', (req, res) => res.json(inventoryInsights(clamp(req.query.days, 1, 365, 30), clamp(req.query.cover, 1, 60, 7))));
  app.get('/api/inventory/insights/:id', (req, res) => {
    const result = itemInsights(Number(req.params.id), clamp(req.query.days, 1, 365, 30));
    return result ? res.json(result) : res.status(404).json({ error: 'Item not found' });
  });
  return { inventoryInsights };
}

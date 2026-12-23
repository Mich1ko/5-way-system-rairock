// ---------- Table visits: each party at a table, for the owner's Sales & orders ----------
// A visit is every order rung up for one party: the same table and the same seating time (a takeout tab counts as its
// own table). For each: when they came in and left, what they had, what they paid and the profit on it.
// Profit = sales without the tax, less what the ingredients cost. An ingredient's cost is the stock item's cost per
// unit (entered in Inventory) times the amount the dish's recipe uses, at today's costs. A dish without a recipe, or
// with an ingredient whose cost isn't entered, has no known cost: it's counted in `uncosted` and left out of the cost.

const orderedAt = (o) => o.ordered_at ?? o.created_at;

// Food in: when the order went in. Food out: when the last of its kitchen items was marked ready. `serving` while some
// are still being made; `no_prep` when nothing on it needed making (bottled drinks and the like).
function foodTimes(o) {
  const made = o.items.filter((i) => i.sends_to_kitchen && i.qty > 0), at = orderedAt(o);
  if (!made.length) return { food_in: at, food_out: at, serving: false, no_prep: true };
  const waiting = made.some((i) => !i.kitchen_ready_at);
  return { food_in: at, food_out: waiting ? null : made.reduce((t, i) => (i.kitchen_ready_at > t ? i.kitchen_ready_at : t), ''), serving: waiting, no_prep: false };
}

export function tableVisitsFor(db) {
  // What a sold line costs in ingredients, in centavos, or null when it can't be known.
  function lineCosts() {
    const recipes = new Map();
    for (const r of db.prepare('SELECT r.menu_item_id, r.qty, r.basis, i.cost_cents FROM menu_recipes r JOIN inventory_items i ON i.id = r.inventory_item_id').all()) {
      if (!recipes.has(r.menu_item_id)) recipes.set(r.menu_item_id, []);
      recipes.get(r.menu_item_id).push(r);
    }
    return (line) => {
      const rows = recipes.get(line.menu_item_id), kilos = line.weight_value == null ? null : line.weight_unit === 'g' ? line.weight_value / 1000 : line.weight_value;
      if (!rows || rows.some((r) => r.cost_cents == null || !r.qty || (r.basis === 'kg' && kilos == null))) return null;
      return rows.reduce((n, r) => n + r.cost_cents * r.qty * (r.basis === 'kg' ? kilos : 1), 0) * line.qty;
    };
  }

  // Sales with no table and no takeout tab (the sheet's other tab).
  const counterSales = (orders) => orders.filter((o) => o.table_id == null && ['paid', 'open'].includes(o.status)).map((o) => ({
    label: o.receipt_label, station: o.station, at: orderedAt(o), ...foodTimes(o), staff_name: o.staff_name ?? null, unpaid: o.status === 'open',
    items: o.items.filter((i) => i.qty > 0).map((i) => ({ name: i.name, qty: i.qty })), total_cents: o.total_cents, payment_method: o.payment_method ?? 'cash',
  })).sort((a, b) => (a.at < b.at ? -1 : 1));

  // `orders` are one day's orders with their items (see attachItems).
  function tableVisits(orders) {
    const costOf = lineCosts(), visits = new Map();
    const takeouts = new Set(db.prepare("SELECT id FROM floor_tables WHERE kind = 'takeout'").all().map((t) => t.id));
    for (const o of [...orders].sort((a, b) => (orderedAt(a) < orderedAt(b) ? -1 : 1))) {
      if (o.table_id == null || !['paid', 'open'].includes(o.status)) continue;
      const key = `${o.table_id}|${o.seated_at ?? orderedAt(o)}`;
      let v = visits.get(key);
      if (!v) visits.set(key, v = { key, table_id: o.table_id, table_name: o.table_name, takeout: takeouts.has(o.table_id), guests: null, customer_tag: null,
        time_in: o.seated_at ?? orderedAt(o), time_out: null, still_seated: false, receipts: [], orders: [], waiters: new Set(), items: new Map(), sales_cents: 0, tax_cents: 0, cost_cents: 0, uncosted: 0, unpaid_cents: 0 });
      v.receipts.push(o.receipt_label);
      // Each order is its own "food in → food out": an additional order later in the meal gets its own line.
      v.orders.push({ label: o.receipt_label, ...foodTimes(o), staff_name: o.staff_name ?? null, total_cents: o.total_cents });
      if (o.staff_name) v.waiters.add(o.staff_name);
      v.customer_tag ??= o.customer_tag ?? null;
      v.sales_cents += o.total_cents; v.tax_cents += o.tax_cents ?? 0;
      if (o.status === 'open') v.unpaid_cents += o.total_cents;
      if (o.guests != null) v.guests = Math.max(v.guests ?? 0, o.guests);
      if (!o.billed_out_at) v.still_seated = true; else if (!v.time_out || o.billed_out_at > v.time_out) v.time_out = o.billed_out_at;
      for (const i of o.items) {
        if (!i.qty) continue;
        const line = v.items.get(i.name) ?? { name: i.name, qty: 0, sales_cents: 0 };
        line.qty += i.qty; line.sales_cents += i.qty * i.unit_price_cents; v.items.set(i.name, line);
        const cost = costOf(i);
        if (cost == null) v.uncosted += i.qty; else v.cost_cents += cost;
      }
    }
    return [...visits.values()].map((v) => {
      const cost = Math.round(v.cost_cents), out = v.still_seated ? null : v.time_out;
      return { ...v, time_out: out, waiters: [...v.waiters], items: [...v.items.values()], cost_cents: cost, profit_cents: v.sales_cents - v.tax_cents - cost,
        minutes: out ? Math.max(0, Math.round((Date.parse(out) - Date.parse(v.time_in)) / 60000)) : null };
    }).sort((a, b) => (a.time_in < b.time_in ? 1 : -1));
  }
  return { tableVisits, counterSales };
}

// The prices per 100 g follow the market, so the cashier is asked for today's at the first sign-in of the day, and
// can change them again at any time. One row per rate: a menu group, with Lapu's meat (unod) and head (ulo) apart.
const KEY = 'day_rates_day';
const rowOf = item => {
  const cut = /\((Unod|Ulo)\)$/.exec(item.name)?.[1];
  return item.category.replace(' (By Weight)', '') + (cut ? ` (${cut})` : '');
};

export function registerDayRates({ app, db, requireRole, getSetting, setSetting, localDate, logActivity, storeBroadcast, money }) {
  const rows = () => {
    const out = new Map();
    for (const item of db.prepare("SELECT id, name, category, price_cents FROM menu_items WHERE pricing_mode = 'weight' AND active = 1 AND status = 'approved' ORDER BY category, id").all()) {
      const name = rowOf(item);
      if (!out.has(name)) out.set(name, { name, cents: item.price_cents, items: [] });
      out.get(name).items.push(item);
    }
    return [...out.values()];
  };
  const view = () => ({ confirmed: getSetting(KEY, '') === localDate(), rows: rows().map(({ name, cents }) => ({ name, cents })) });

  app.get('/api/pos/day-rates', requireRole('pos'), (req, res) => res.json(view()));
  // Only the rows that were changed are sent; sending none confirms the prices as they are.
  app.post('/api/pos/day-rates', requireRole('pos'), (req, res) => {
    const changes = req.body?.rates, known = new Map(rows().map(r => [r.name, r]));
    if (!Array.isArray(changes) || !changes.every(c => c && known.has(c.name) && Number.isSafeInteger(c.cents) && c.cents > 0 && c.cents <= 1_000_000))
      return res.status(400).json({ error: 'Enter a price per 100 g between ₱0.01 and ₱10,000' });
    const update = db.prepare('UPDATE menu_items SET price_cents = ?, version = version + 1 WHERE id = ? AND price_cents != ?');
    db.exec('SAVEPOINT day_rates');
    try {
      for (const { name, cents } of changes) {
        const row = known.get(name);
        let changed = 0;
        for (const item of row.items) changed += Number(update.run(cents, item.id, cents).changes);
        if (changed) logActivity(req, 'menu.edited', `Today’s price for ${name}: ${row.cents ? money(row.cents) : 'typed'} to ${money(cents)} per 100 g`);
      }
      setSetting(KEY, localDate());
      db.exec('RELEASE day_rates');
    } catch (e) { db.exec('ROLLBACK TO day_rates; RELEASE day_rates'); throw e; }
    if (changes.length) storeBroadcast(['pos', 'waiter', 'admin']).emit('menu.updated');
    res.json(view());
  });
}

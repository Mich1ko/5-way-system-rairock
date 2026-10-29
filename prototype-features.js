// Features adapted from Ambiente-Proto for the standalone RaiRock database.
import crypto from 'node:crypto';
import { portionLabel } from './sale-portions.js';

export function initPrototypeFeatures(db) {
  const columns = new Set(db.prepare('PRAGMA table_info(order_items)').all().map(c => c.name));
  for (const name of ['kitchen_started_at', 'kitchen_ready_at']) {
    if (!columns.has(name)) db.exec(`ALTER TABLE order_items ADD COLUMN ${name} TEXT`);
  }
  if (!columns.has('discount_eligible_qty')) db.exec('ALTER TABLE order_items ADD COLUMN discount_eligible_qty INTEGER');
  const orderColumns = new Set(db.prepare('PRAGMA table_info(orders)').all().map(c=>c.name));
  for (const [name,type] of Object.entries({ordered_at:'TEXT',settlement_client_id:'TEXT'})) if(!orderColumns.has(name)) db.exec(`ALTER TABLE orders ADD COLUMN ${name} ${type}`);
  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_orders_settlement ON orders(settlement_client_id) WHERE settlement_client_id IS NOT NULL');
  db.exec(`CREATE TABLE IF NOT EXISTS menu_recipes (
    menu_item_id INTEGER NOT NULL REFERENCES menu_items(id),
    inventory_item_id INTEGER NOT NULL REFERENCES inventory_items(id),
    qty REAL NOT NULL, PRIMARY KEY (menu_item_id, inventory_item_id));
    CREATE TABLE IF NOT EXISTS order_recipe_usage (
    order_id INTEGER NOT NULL REFERENCES orders(id), menu_item_id INTEGER NOT NULL,
    inventory_item_id INTEGER NOT NULL REFERENCES inventory_items(id), per_item REAL NOT NULL,
    sold_qty INTEGER NOT NULL, PRIMARY KEY(order_id, menu_item_id, inventory_item_id));`);
  db.exec(`CREATE TABLE IF NOT EXISTS order_recipe_menus (
    order_id INTEGER NOT NULL REFERENCES orders(id), menu_item_id INTEGER NOT NULL,
    PRIMARY KEY(order_id,menu_item_id));`);
  // Preserve completed historical tickets; no retrospective inventory deductions.
  db.exec(`UPDATE order_items SET kitchen_ready_at =
    (SELECT kitchen_ready_at FROM orders WHERE id = order_id),
    kitchen_started_at = (SELECT kitchen_started_at FROM orders WHERE id = order_id)
    WHERE kitchen_ready_at IS NULL AND order_id IN (SELECT id FROM orders WHERE kitchen_status = 'ready')`);
}

export function registerPrototypeFeatures({ app, db, requireRole, stationOf, loadOrder, attachItems,
  storeBroadcast, logActivity, announceStock, matchesSecret, setSetting, screenCounts, dayRange }) {
  const round = n => Math.round(n * 1000) / 1000;

  app.get('/api/admin/menu', (req, res) => res.json(db.prepare("SELECT *,unavailable_since IS NULL AS available FROM menu_items WHERE active=1 AND status='approved' ORDER BY category,name").all()));
  app.patch('/api/admin/menu/:id', (req, res) => {
    const item = db.prepare("SELECT * FROM menu_items WHERE id=? AND active=1 AND status='approved'").get(Number(req.params.id));
    if (!item) return res.status(404).json({ error: 'Menu item not found' });
    const { name, category, priceCents, pricingMode, sendsToKitchen, expectedVersion } = req.body ?? {};
    if (expectedVersion !== item.version) return res.status(409).json({ error: 'Menu changed. Reload before saving.' });
    if (typeof name !== 'string' || !name.trim() || name.trim().length > 60 || typeof category !== 'string' || !category.trim() || category.trim().length > 30 ||
      !['fixed', 'weight'].includes(pricingMode) || !Number.isSafeInteger(priceCents) || priceCents < 0 || priceCents > 100000000 || (pricingMode === 'fixed' && priceCents === 0) || typeof sendsToKitchen !== 'boolean') {
      return res.status(400).json({ error: 'Enter a name, category, pricing mode and valid price' });
    }
    if (db.prepare("SELECT id FROM menu_items WHERE id!=? AND active=1 AND status='approved' AND lower(name)=lower(?) AND lower(category)=lower(?)").get(item.id,name.trim(),category.trim())) return res.status(400).json({ error: 'That menu item already exists in this category' });
    db.exec('SAVEPOINT edit_menu');
    try {
      db.prepare('UPDATE menu_items SET name=?,category=?,price_cents=?,pricing_mode=?,sends_to_kitchen=?,version=version+1 WHERE id=?')
        .run(name.trim(),category.trim(),pricingMode === 'weight' ? 0 : priceCents,pricingMode,sendsToKitchen ? 1 : 0,item.id);
      logActivity(req,'menu.edited',`Updated ${item.name} to ${name.trim()} (${pricingMode})`);
      db.exec('RELEASE edit_menu');
    } catch(e) { db.exec('ROLLBACK TO edit_menu; RELEASE edit_menu'); throw e; }
    storeBroadcast(['pos','barista','admin']).emit('menu.updated');
    res.json({ ok:true });
  });

  // Called in the sale transaction. Recipes are captured per sale so changing a recipe later
  // cannot change how much stock an edit or void returns.
  function reconcileRecipes(req, orderId, items, note, beforeItems = []) {
    const counts = new Map();
    for (const line of items) counts.set(line.menu_item_id, (counts.get(line.menu_item_id) ?? 0) + line.qty);
    const usage = db.prepare('SELECT * FROM order_recipe_usage WHERE order_id = ?').all(orderId);
    const had = new Set(db.prepare('SELECT menu_item_id FROM order_recipe_menus WHERE order_id=?').all(orderId).map(r => r.menu_item_id));
    // Old receipts predate stock recipes. Their already-sold quantities have no deductions to return.
    const baseline = new Map();
    for (const line of beforeItems) baseline.set(line.menu_item_id, (baseline.get(line.menu_item_id) ?? 0) + line.qty);
    for (const [menuId] of counts) if (!had.has(menuId)) {
      db.prepare('INSERT INTO order_recipe_menus VALUES(?,?)').run(orderId, menuId);
      for (const recipe of db.prepare(`SELECT r.* FROM menu_recipes r JOIN inventory_items i
        ON i.id = r.inventory_item_id WHERE menu_item_id = ? AND i.active = 1`).all(menuId)) {
        if (baseline.has(menuId)) continue;
        usage.push({ order_id: orderId, menu_item_id: menuId, inventory_item_id: recipe.inventory_item_id, per_item: recipe.qty, sold_qty: 0 });
      }
    }
    const changed = new Map();
    for (const row of usage) {
      const qty = counts.get(row.menu_item_id) ?? 0;
      const change = round((row.sold_qty - qty) * row.per_item);
      db.prepare(`INSERT INTO order_recipe_usage (order_id,menu_item_id,inventory_item_id,per_item,sold_qty)
        VALUES (?,?,?,?,?) ON CONFLICT(order_id,menu_item_id,inventory_item_id) DO UPDATE SET sold_qty=excluded.sold_qty`)
        .run(orderId, row.menu_item_id, row.inventory_item_id, row.per_item, qty);
      if (!change) continue;
      const before = db.prepare('SELECT * FROM inventory_items WHERE id = ?').get(row.inventory_item_id);
      if (!changed.has(before.id)) changed.set(before.id, before);
      const quantity = round(before.quantity + change), at = new Date().toISOString();
      db.prepare('UPDATE inventory_items SET quantity=?,updated_at=?,updated_by=?,version=version+1 WHERE id=?')
        .run(quantity, at, req.staff?.name ?? req.role, before.id);
      db.prepare(`INSERT INTO inventory_log(item_id,at,actor,actor_name,kind,change,quantity_after,note)
        VALUES(?,?,?,?,?,?,?,?)`).run(before.id, at, req.role, req.staff?.name ?? null, change < 0 ? 'sold' : 'returned', change, quantity, note);
    }
    return () => { for (const [id, before] of changed) announceStock(req, before, db.prepare('SELECT * FROM inventory_items WHERE id=?').get(id)); };
  }

  app.get('/api/admin/recipes', (req, res) => res.json(db.prepare(`SELECT r.*,i.name,i.unit FROM menu_recipes r
    JOIN inventory_items i ON i.id=r.inventory_item_id WHERE i.active=1 ORDER BY lower(i.name)`).all()));
  app.put('/api/admin/recipes/:menuId', (req, res) => {
    const menu = db.prepare("SELECT * FROM menu_items WHERE id=? AND active=1 AND status='approved'").get(Number(req.params.menuId));
    if (!menu) return res.status(404).json({ error: 'Menu item not found' });
    const ingredients = req.body?.ingredients;
    if (!Array.isArray(ingredients) || ingredients.length > 100) return res.status(400).json({ error: 'Enter a list of up to 100 ingredients' });
    const rows = new Map();
    for (const input of ingredients) {
      const id = Number(input?.inventoryItemId), qty = input?.qty;
      if (!db.prepare('SELECT id FROM inventory_items WHERE id=? AND active=1').get(id) ||
        typeof qty !== 'number' || !Number.isFinite(qty) || round(qty) <= 0 || qty > 1000000 || rows.has(id)) {
        return res.status(400).json({ error: 'Choose each stock item once and enter an amount of at least 0.001' });
      }
      rows.set(id, round(qty));
    }
    db.exec('SAVEPOINT recipe_write');
    try {
      db.prepare('DELETE FROM menu_recipes WHERE menu_item_id=?').run(menu.id);
      for (const [id, qty] of rows) db.prepare('INSERT INTO menu_recipes VALUES(?,?,?)').run(menu.id, id, qty);
      logActivity(req, 'menu.recipe', `Updated stock recipe for ${menu.name}`);
      db.exec('RELEASE recipe_write');
    } catch (e) { db.exec('ROLLBACK TO recipe_write; RELEASE recipe_write'); throw e; }
    storeBroadcast(['admin', 'inventory']).emit('inventory.updated', {});
    res.json({ ok: true });
  });

  app.post('/api/admin/password', (req, res) => {
    if (!matchesSecret('admin', req.body?.current)) return res.status(403).json({ error: 'Current password is wrong' });
    const password = req.body?.password;
    if (typeof password !== 'string' || password.length < 10 || password.length > 200) return res.status(400).json({ error: 'Use a password of 10–200 characters' });
    const salt = crypto.randomBytes(16).toString('hex');
    setSetting('pin_admin_hash', `scrypt:${salt}:${crypto.scryptSync(password, salt, 64).toString('hex')}`);
    logActivity(req, 'settings.changed', 'Changed the owner password');
    res.json({ ok: true });
  });

  app.get('/api/admin/screens', (req, res) => res.json(screenCounts()));
  app.get('/api/pos/kitchen-screens', (req, res) => res.json({ screens: screenCounts().kitchen }));
  app.get('/api/pos/ready', (req, res) => {
    const since = new Date(Date.now() - 3600000).toISOString();
    const rows = attachItems(db.prepare(`SELECT * FROM orders WHERE status IN ('paid','open') AND kitchen_status='ready'
      AND kitchen_ready_at>=? AND station=? ORDER BY kitchen_ready_at`).all(since, stationOf(req, req.query.station)));
    res.json(rows.map(o => ({ key: `order:${o.id}:${o.edit_count}`, title: o.table_name ?? 'Takeout', label: o.receipt_label,
      ready_at: o.kitchen_ready_at, items: o.items.filter(i => i.sends_to_kitchen).map(i => ({ name: portionLabel(i), qty: i.qty })) })));
  });

  app.patch('/api/orders/:id/items/:itemId/kitchen', requireRole('kitchen'), (req, res) => {
    const state = typeof req.body?.ready === 'boolean' ? req.body.ready ? 'ready' : 'waiting' : req.body?.state;
    if (!['waiting', 'cooking', 'ready'].includes(state)) return res.status(400).json({ error: 'Choose waiting, cooking or ready' });
    const order = loadOrder(Number(req.params.id));
    if (!order || !['paid','open'].includes(order.status) || !['new', 'preparing'].includes(order.kitchen_status)) return res.status(409).json({ error: 'This ticket is no longer open' });
    const item = order.items.find(i => i.id === Number(req.params.itemId) && i.sends_to_kitchen);
    if (!item) return res.status(404).json({ error: 'Item not found on this ticket' });
    const now = new Date().toISOString();
    db.exec('SAVEPOINT kitchen_item');
    try {
      db.prepare('UPDATE order_items SET kitchen_started_at=?,kitchen_ready_at=?,ready_qty=? WHERE id=?')
        .run(state === 'waiting' ? null : item.kitchen_started_at ?? now, state === 'ready' ? now : null, state === 'ready' ? item.qty : 0, item.id);
      const lines = db.prepare('SELECT * FROM order_items WHERE order_id=? AND sends_to_kitchen=1').all(order.id);
      const ready = lines.every(i => i.kitchen_ready_at), touched = lines.some(i => i.kitchen_started_at);
      db.prepare('UPDATE orders SET kitchen_status=?,kitchen_started_at=?,kitchen_ready_at=?,version=version+1 WHERE id=?')
        .run(ready ? 'ready' : touched ? 'preparing' : 'new', touched ? order.kitchen_started_at ?? now : null, ready ? now : null, order.id);
      db.exec('RELEASE kitchen_item');
    } catch (e) { db.exec('ROLLBACK TO kitchen_item; RELEASE kitchen_item'); throw e; }
    const updated = loadOrder(order.id);
    storeBroadcast(['kitchen', 'pos', 'barista', 'admin']).emit('ticket.updated', updated);
    storeBroadcast(['pos', 'barista', 'admin']).emit('tables.updated');
    res.json(updated);
  });

  app.get('/api/admin/table-heat', (req, res) => {
    const days = Number(req.query.days ?? 30);
    if (!Number.isInteger(days) || days < 1 || days > 366) return res.status(400).json({ error: 'Choose 1–366 days' });
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Manila' }).format(new Date());
    const since = new Date(Date.parse(dayRange(today)[0]) - (days - 1) * 86400000).toISOString();
    const tables = db.prepare('SELECT id,name,seats FROM floor_tables WHERE active=1 ORDER BY id').all()
      .map(t => ({ ...t, seatings: 0, guests: 0, minutes: 0, timed: 0 }));
    const parties = new Map(), byId = new Map(tables.map(t => [t.id, t]));
    for (const o of db.prepare("SELECT * FROM orders WHERE table_id IS NOT NULL AND status='paid' AND COALESCE(seated_at,created_at)>=?").all(since)) {
      const key = `${o.table_id}:${o.seated_at ?? o.id}`;
      const p = parties.get(key) ?? { tableId: o.table_id, start: o.seated_at ?? o.created_at, guests: 0, end: null };
      p.guests = Math.max(p.guests, o.guests ?? 1); p.end = o.billed_out_at ?? p.end; parties.set(key, p);
    }
    for (const p of parties.values()) {
      const t = byId.get(p.tableId); if (!t) continue;
      t.seatings++; t.guests += p.guests;
      if (p.end) { t.timed++; t.minutes += Math.max(0, Math.round((Date.parse(p.end) - Date.parse(p.start)) / 60000)); }
    }
    res.json({ from: new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Manila' }).format(new Date(since)), days, tables, others: [] });
  });
  return { reconcileRecipes };
}

import { preparationStation, PREP_STATIONS, stationItems, completionField } from './preparation.js';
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
  storeBroadcast, logActivity, announceStock, matchesSecret, setSetting, screenCounts, funnel, dayRange, menuItemDetails, endAdminSessions }) {
  const round = n => Math.round(n * 1000) / 1000;

  app.get('/api/admin/menu', (req, res) => res.json(db.prepare("SELECT *,unavailable_since IS NULL AS available FROM menu_items WHERE active=1 AND status='approved' ORDER BY category,name").all().map(i=>({...i,prep_station:preparationStation(i),
    // What the POS "i" shows now; the owner's own text is in `description`.
    shown_description:menuItemDetails(req,i).description??''}))));
  app.patch('/api/admin/menu/:id', (req, res) => {
    const item = db.prepare("SELECT * FROM menu_items WHERE id=? AND active=1 AND status='approved'").get(Number(req.params.id));
    if (!item) return res.status(404).json({ error: 'Menu item not found' });
    const { name, category, priceCents, pricingMode, sendsToKitchen, prepStation, expectedVersion, description } = req.body ?? {};
    if (description != null && (typeof description !== 'string' || description.trim().length > 500)) return res.status(400).json({ error: 'Description must be at most 500 characters' });
    if (expectedVersion !== item.version) return res.status(409).json({ error: 'Menu changed. Reload before saving.' });
    if (typeof name !== 'string' || !name.trim() || name.trim().length > 60 || typeof category !== 'string' || !category.trim() || category.trim().length > 30 ||
      !['fixed', 'weight'].includes(pricingMode) || !Number.isSafeInteger(priceCents) || priceCents < 0 || priceCents > 1_000_000 || (pricingMode === 'fixed' && priceCents === 0) || typeof sendsToKitchen !== 'boolean') {
      return res.status(400).json({ error: 'Enter a name, category, pricing mode and valid price' });
    }
    if (db.prepare("SELECT id FROM menu_items WHERE id!=? AND active=1 AND status='approved' AND lower(name)=lower(?) AND lower(category)=lower(?)").get(item.id,name.trim(),category.trim())) return res.status(400).json({ error: 'That menu item already exists in this category' });
    if(prepStation!=null&&!['kitchen','none'].includes(prepStation))return res.status(400).json({error:'Choose a preparation station'});
    // A fixed price has no weight, so stock taken by the kilo could never be worked out and every sale would be refused.
    if (pricingMode === 'fixed' && db.prepare("SELECT 1 FROM menu_recipes r JOIN inventory_items i ON i.id=r.inventory_item_id WHERE r.menu_item_id=? AND r.basis='kg'").get(item.id)) return res.status(409).json({ error: `${item.name} takes its stock by the kilo. Change what it uses in Inventory → Menu stock links to an amount per order first, then give it a fixed price.` });
    db.exec('SAVEPOINT edit_menu');
    try {
      db.prepare('UPDATE menu_items SET name=?,category=?,price_cents=?,pricing_mode=?,sends_to_kitchen=?,version=version+1 WHERE id=?')
        .run(name.trim(),category.trim(),priceCents,pricingMode,sendsToKitchen ? 1 : 0,item.id);
      if(description!=null)db.prepare('UPDATE menu_items SET description=? WHERE id=?').run(description.trim()||null,item.id);
      if(prepStation!=null)db.prepare('UPDATE menu_items SET prep_station=?,sends_to_kitchen=? WHERE id=?').run(prepStation,prepStation==='none'?0:1,item.id);
      logActivity(req,'menu.edited',`Updated ${item.name} to ${name.trim()} (${pricingMode})`);
      db.exec('RELEASE edit_menu');
    } catch(e) { db.exec('ROLLBACK TO edit_menu; RELEASE edit_menu'); throw e; }
    storeBroadcast(['pos','waiter','admin']).emit('menu.updated');
    res.json({ ok:true });
  });

  app.post('/api/admin/password', (req, res) => {
    if (!matchesSecret('admin', req.body?.current)) return res.status(403).json({ error: 'Current password is wrong' });
    const password = req.body?.password;
    if (typeof password !== 'string' || password.length < 10 || password.length > 200) return res.status(400).json({ error: 'Use a password of 10–200 characters' });
    const salt = crypto.randomBytes(16).toString('hex');
    setSetting('pin_admin_hash', `scrypt:${salt}:${crypto.scryptSync(password, salt, 64).toString('hex')}`);
    logActivity(req, 'settings.changed', 'Changed the owner password; the owner is signed out on every other device');
    endAdminSessions(0, req, res);
    res.json({ ok: true });
  });

  app.get('/api/admin/screens', (req, res) => res.json(screenCounts()));
  app.get('/api/pos/kitchen-screens', async (req, res) => { const kitchen = await funnel.answering('kitchen'); res.json({ screens: kitchen, stations: { kitchen } }); });
  app.get('/api/pos/ready', (req,res)=>{
    const since=new Date(Date.now()-3600000).toISOString();
    const rows=attachItems(db.prepare("SELECT * FROM orders WHERE status IN ('paid','open') AND station=? AND kitchen_completed_at>=? ORDER BY id").all(stationOf(req,req.query.station),since));
    res.json(rows.flatMap(o => PREP_STATIONS
      .filter(s => o[completionField(s)] >= since && stationItems(o,s).length)
      .map(s => ({key:`order:${o.id}:${s}:${o[completionField(s)]}`,legacy_key:`order:${o.id}:${o.edit_count}`,title:o.table_name??'Takeout',label:o.receipt_label,
        preparation_station:s,ready_at:o[completionField(s)],items:stationItems(o,s).map(i=>({name:portionLabel(i),qty:i.qty}))}))));
  });

  app.get('/api/admin/table-heat', (req, res) => {
    const days = Number(req.query.days ?? 30);
    if (!Number.isInteger(days) || days < 1 || days > 366) return res.status(400).json({ error: 'Choose 1–366 days' });
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Manila' }).format(new Date());
    const since = new Date(Date.parse(dayRange(today)[0]) - (days - 1) * 86400000).toISOString();
    const tables = db.prepare('SELECT id,name,seats FROM floor_tables WHERE active=1 AND kind!=\'takeout\' ORDER BY id').all()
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
  return {};
}

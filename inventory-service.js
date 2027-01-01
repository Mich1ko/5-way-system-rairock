import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { stockBooks, renamedStockCategories } from './inventory-catalog.js';
import { initPieces, isMass, stockPieces } from './stock-pieces.js';
import { initPrep, stockPrep } from './stock-prep.js';

const scaled = n => Math.round(n * 1000);
const qty = n => scaled(n) / 1000;
const fail = (message, status = 400, details = {}) => { throw Object.assign(new Error(message), { status, details }); };
const validQty = n => typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= 1e6 && Math.abs(n * 1000 - scaled(n)) < 1e-6;
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Manila', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const digest = value => crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');
let pendingBroadcasts = null;
export function inventoryBroadcast(send) { if(pendingBroadcasts)pendingBroadcasts.push(send);else send(); }
export function finishInventoryBroadcasts(commit) { const queued=pendingBroadcasts??[];pendingBroadcasts=null;if(commit)for(const send of queued)send(); }
function column(db, table, name, type) {
  if (!db.prepare(`PRAGMA table_info(${table})`).all().some(c => c.name === name)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${name} ${type}`);
}
export function initInventory(db) {
  const installed=db.prepare('PRAGMA table_info(menu_items)').all().some(c=>c.name==='stock_mode');
  if(!installed&&db.prepare('SELECT COUNT(*) n FROM inventory_items').get().n){
    const file=db.prepare('PRAGMA database_list').all().find(r=>r.name==='main')?.file;
    if(file){
      const backup=`${file}.before-inventory-${Date.now()}.bak`;
      db.prepare('VACUUM INTO ?').run(backup);
      const copy=new DatabaseSync(backup,{readOnly:true});
      try{if(copy.prepare('PRAGMA integrity_check').get().integrity_check!=='ok')throw new Error('Inventory migration backup failed verification');}finally{copy.close();}
    }
  }
  db.exec('SAVEPOINT inventory_migration');
  try {
    column(db, 'inventory_items', 'category', "TEXT NOT NULL DEFAULT 'Other'");
    column(db, 'inventory_items', 'conversions_json', "TEXT NOT NULL DEFAULT '{}'");
    column(db, 'inventory_items', 'cost_cents', 'REAL'); // what one unit costs to buy, in centavos; NULL until entered
    // ingredient (bought) | portion (prepped in the kitchen) | supply. Items already counted in portions start as portions.
    const sorted = db.prepare('PRAGMA table_info(inventory_items)').all().some(c => c.name === 'kind');
    column(db, 'inventory_items', 'kind', "TEXT NOT NULL DEFAULT 'ingredient'");
    if (!sorted) db.exec("UPDATE inventory_items SET kind='portion' WHERE lower(unit) IN ('portion','portions')");
    column(db, 'inventory_items', 'by_piece', 'INTEGER NOT NULL DEFAULT 0'); // each piece weighed and kept on its own (stock-pieces.js)
    initPrep(db);
    initPieces(db);
    column(db, 'menu_items', 'stock_mode', "TEXT NOT NULL DEFAULT 'review'");
    column(db, 'menu_items', 'recipe_version', 'INTEGER NOT NULL DEFAULT 1');
    column(db, 'menu_recipes', 'basis', "TEXT NOT NULL DEFAULT 'portion'");
    for (const [name, type] of Object.entries({ quantity_before: 'REAL', order_id: 'INTEGER', order_line_id: 'INTEGER', operation_id: 'TEXT', waste_quantity: 'REAL NOT NULL DEFAULT 0', unit_snapshot: 'TEXT' })) column(db, 'inventory_log', name, type);
    db.exec(`CREATE TABLE IF NOT EXISTS inventory_operations (id TEXT PRIMARY KEY, fingerprint TEXT NOT NULL, response TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS inventory_baselines (item_id INTEGER PRIMARY KEY, quantity REAL NOT NULL, log_id INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS inventory_order_tracking (order_id INTEGER PRIMARY KEY);
      CREATE TABLE IF NOT EXISTS inventory_line_usage (order_id INTEGER NOT NULL, line_id INTEGER NOT NULL, item_id INTEGER NOT NULL, recipe_json TEXT NOT NULL, required REAL NOT NULL, PRIMARY KEY(order_id,line_id,item_id));
      CREATE TABLE IF NOT EXISTS inventory_line_capture (order_id INTEGER NOT NULL, line_id INTEGER NOT NULL, PRIMARY KEY(order_id,line_id));
      CREATE TABLE IF NOT EXISTS inventory_approvals (id TEXT PRIMARY KEY, fingerprint TEXT NOT NULL, versions TEXT NOT NULL, reason TEXT NOT NULL, expires TEXT NOT NULL, used INTEGER NOT NULL DEFAULT 0);
      CREATE INDEX IF NOT EXISTS inventory_log_at ON inventory_log(at,id);
      CREATE INDEX IF NOT EXISTS inventory_line_usage_item ON inventory_line_usage(item_id);
      INSERT OR IGNORE INTO inventory_baselines SELECT id, quantity, (SELECT COALESCE(MAX(id),0) FROM inventory_log) FROM inventory_items;`);
    column(db, 'inventory_operations', 'at', 'TEXT'); // when it was answered; old answers are cleared (db-care.js)
    db.prepare('UPDATE inventory_operations SET at=? WHERE at IS NULL').run(new Date().toISOString());
    column(db, 'inventory_line_usage', 'cooked', 'REAL NOT NULL DEFAULT 0'); // of `required`: already cooked when an edit sent the line back to waiting
    for (const [from, to] of Object.entries(renamedStockCategories)) db.prepare('UPDATE inventory_items SET category=? WHERE category=?').run(to, from);
    db.exec('RELEASE inventory_migration');
  } catch(e) { db.exec('ROLLBACK TO inventory_migration; RELEASE inventory_migration'); throw e; }
}

export function inventoryService({ app, db, requireRole, announceStock, storeBroadcast, loadOrder, logActivity }) {
  const item = id => db.prepare('SELECT * FROM inventory_items WHERE id=?').get(id);
  const names = (sql, id) => db.prepare(sql).all(id).map(r => r.name);
  // Where it goes: the dishes that take it out when sold, and the portions made from it.
  const usedIn = id => [
    ...names("SELECT m.name FROM menu_recipes r JOIN menu_items m ON m.id=r.menu_item_id WHERE r.inventory_item_id=? AND m.active=1 AND m.status='approved' ORDER BY lower(m.name)", id),
    ...names("SELECT i.name||' (prep)' name FROM prep_recipes p JOIN inventory_items i ON i.id=p.portion_id WHERE p.ingredient_id=? AND i.active=1 ORDER BY lower(i.name)", id)];
  const prepUses = id => names('SELECT i.name FROM prep_recipes p JOIN inventory_items i ON i.id=p.ingredient_id WHERE p.portion_id=? AND i.active=1 ORDER BY lower(i.name)', id);
  // The unit can still be corrected until something was counted, moved or sold in it.
  const used = id => !!db.prepare("SELECT 1 FROM inventory_log WHERE item_id=? AND (change<>0 OR kind='count') LIMIT 1").get(id) || !!db.prepare('SELECT 1 FROM inventory_line_usage WHERE item_id=? LIMIT 1').get(id);
  const resultItem = row => ({ ...row, unit_open: !used(row.id), used_in: usedIn(row.id), prep_uses: row.kind === 'portion' ? prepUses(row.id) : [], pieces: row.by_piece ? pieces.summary(row.id) : null, low: row.quantity < row.threshold, conversions: JSON.parse(row.conversions_json), needsCount: row.quantity < 0 || !db.prepare("SELECT 1 FROM inventory_log WHERE item_id=? AND kind='count'").get(row.id) });
  // The same for a whole list, looked up once for all items: the stock board reloads after every order, and asking
  // per item would hold up the till while 182 of them are read.
  function resultItems(rows) {
    const group = sql => { const map = new Map(); for (const { id, name } of db.prepare(sql).all()) { if (!map.has(id)) map.set(id, []); map.get(id).push(name); } return map; };
    const ids = sql => new Set(db.prepare(sql).all().map(r => r.id));
    const dishes = group("SELECT r.inventory_item_id id,m.name FROM menu_recipes r JOIN menu_items m ON m.id=r.menu_item_id WHERE m.active=1 AND m.status='approved' ORDER BY lower(m.name)");
    const preps = group("SELECT p.ingredient_id id,i.name||' (prep)' name FROM prep_recipes p JOIN inventory_items i ON i.id=p.portion_id WHERE i.active=1 ORDER BY lower(i.name)");
    const uses = group('SELECT p.portion_id id,i.name FROM prep_recipes p JOIN inventory_items i ON i.id=p.ingredient_id WHERE i.active=1 ORDER BY lower(i.name)');
    const has = sql => { const q = db.prepare(sql); return id => !!q.get(id); };
    const counted = has("SELECT 1 FROM inventory_log WHERE item_id=? AND kind='count' LIMIT 1"), moved = has('SELECT 1 FROM inventory_log WHERE item_id=? AND change<>0 LIMIT 1'), sold = ids('SELECT DISTINCT item_id id FROM inventory_line_usage');
    return rows.map(row => { const wasCounted = counted(row.id); return { ...row, unit_open: !wasCounted && !sold.has(row.id) && !moved(row.id), used_in: [...dishes.get(row.id) ?? [], ...preps.get(row.id) ?? []],
      prep_uses: row.kind === 'portion' ? uses.get(row.id) ?? [] : [], pieces: row.by_piece ? pieces.summary(row.id) : null, low: row.quantity < row.threshold,
      conversions: JSON.parse(row.conversions_json), needsCount: row.quantity < 0 || !wasCounted }; });
  }
  function transaction(fn) {
    db.exec('SAVEPOINT inventory_write');
    try { const value = fn(); db.exec('RELEASE inventory_write'); return value; }
    catch(e) { db.exec('ROLLBACK TO inventory_write; RELEASE inventory_write'); throw e; }
  }
  function move(req, id, change, kind, note, extra = {}) {
    const before = item(id);
    if (!before) fail('Stock item not found', 404);
    const afterQuantity = (scaled(before.quantity) + scaled(change)) / 1000;
    const at = new Date().toISOString();
    db.prepare('UPDATE inventory_items SET quantity=?, version=version+1, updated_at=?, updated_by=? WHERE id=?').run(afterQuantity, at, req.staff?.name ?? req.role, id);
    db.prepare(`INSERT INTO inventory_log(item_id,at,actor,actor_name,kind,change,quantity_after,note,quantity_before,order_id,order_line_id,operation_id,waste_quantity,unit_snapshot)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(id, at, req.role, req.staff?.name ?? null, kind, qty(change), afterQuantity, note || null, before.quantity, extra.orderId ?? null, extra.lineId ?? null, req.body?.operationId ?? req.body?.clientId ?? null, extra.waste ?? 0, before.unit);
    return before;
  }
  const saveAnswer = (id, fingerprint, response) => db.prepare('INSERT INTO inventory_operations(id,fingerprint,response,at) VALUES(?,?,?,?)').run(id, fingerprint, JSON.stringify(response), new Date().toISOString());
  function replay(req, action, fn) {
    const id = req.body?.operationId;
    if (typeof id !== 'string' || id.length < 8 || id.length > 100) fail('A valid operation ID is required');
    const fingerprint = digest({ action, actor: req.staff?.id ?? req.role, body: req.body });
    return transaction(() => {
      const prior = db.prepare('SELECT * FROM inventory_operations WHERE id=?').get(id);
      if (prior) { if (prior.fingerprint !== fingerprint) fail('This operation ID was already used for different contents', 409); return JSON.parse(prior.response); }
      const response = fn();
      saveAnswer(id, fingerprint, response);
      return response;
    });
  }
  function version(row, expected) { if (expected !== row.version) fail('Stock changed. Reload the latest balance before saving.', 409, { current: resultItem(row) }); }
  function convert(amount, unit, row) {
    if (!validQty(amount)) fail('Enter a non-negative amount with at most 3 decimal places');
    if (!unit || unit === row.unit) return amount;
    const metric = { kg: ['mass', 1000], g: ['mass', 1], L: ['volume', 1000], mL: ['volume', 1] };
    const a = metric[unit], b = metric[row.unit];
    const factor = a && b && a[0] === b[0] ? a[1] / b[1] : JSON.parse(row.conversions_json)[unit];
    if (!(factor > 0)) fail('No conversion is configured for that unit');
    const value = qty(amount * factor);
    if (amount > 0 && value === 0 || value > 1e6) fail('Converted quantity is outside the supported range');
    return value;
  }
  const checkKind = (kind, unit, byPiece) => {
    if (!['ingredient','portion','supply'].includes(kind)) fail('Choose ingredient, portion or supply');
    if (typeof byPiece !== 'boolean') fail('Choose whether each piece is weighed');
    if (byPiece && !isMass(unit)) fail('Only stock kept in g or kg can be weighed piece by piece');
  };
  const shared = { app, db, requireRole, replay, version, move, item, resultItem, fail, validQty, qty, announceStock, storeBroadcast, logActivity };
  const pieces = stockPieces(shared), prep = stockPrep(shared);
  // All order writers below are synchronous. Persist successful replies in the
  // same outer transaction, so a lost response cannot apply an edit twice.
  app.use((req,res,next)=>{
    if(!((req.method==='POST'&&req.path==='/api/orders')||(req.method==='PATCH'&&/^\/api\/orders\/[^/]+$/.test(req.path))||(req.method==='POST'&&/^\/api\/orders\/[^/]+\/void$/.test(req.path))))return next();
    const id=req.body?.operationId??(req.path==='/api/orders'?req.body?.clientId:null);
    if(typeof id!=='string'||!id||id.length>100)return next(Object.assign(new Error('An operation ID is required'),{status:400}));
    // The same order sent again is the same order, whoever's code is typed and whenever it's sent: only what's in it counts.
    const body={...req.body},ringUp=req.path==='/api/orders';
    for(const key of ['stockApprovalId','createdAt','expectedTotalCents','staffCode'])delete body[key];
    const fingerprint=digest({path:req.path,method:req.method,body});
    const earlier=()=>{const whole={...req.body};delete whole.stockApprovalId;return digest({path:req.path,method:req.method,body:whole,actor:req.staff?.id??req.role});}; // as saved before December 2026
    const prior=db.prepare('SELECT * FROM inventory_operations WHERE id=?').get(`order:${id}`);
    if(prior){
      const saved=JSON.parse(prior.response),order=ringUp?loadOrder(saved.id):null;
      if(prior.fingerprint!==fingerprint&&prior.fingerprint!==earlier())return next(Object.assign(new Error(order?`This order already reached the server as #${order.receipt_label}, before it was changed here. Take off what was already sent, then send the rest.`:'This change was already saved. Reload the receipt to see it.'),{status:409,details:{code:'ALREADY_SENT',...(order?{order}:{})}}));
      return res.json(order??saved);
    }
    db.exec('SAVEPOINT inventory_order_operation');
    pendingBroadcasts=[];
    req.inventoryTransaction=true;
    const json=res.json.bind(res);
    res.json=data=>{
      res.json=json;
      if(req.inventoryTransaction){
        if(res.statusCode<400){saveAnswer(`order:${id}`,fingerprint,data);db.exec('RELEASE inventory_order_operation');}
        else db.exec('ROLLBACK TO inventory_order_operation; RELEASE inventory_order_operation');
        req.inventoryTransaction=false;
        finishInventoryBroadcasts(res.statusCode<400);
      }
      return json(data);
    };
    next();
  });

  app.get('/api/inventory/catalog', (req, res) => res.json(stockBooks));
  app.get('/api/inventory', (req, res) => res.json(resultItems(db.prepare('SELECT * FROM inventory_items WHERE active=1 ORDER BY category,name').all())));
  // The owner, the cashier or the inspector adds an item with its current stock and the level to reorder at. The
  // cashier and the inspector always sign it with their own staff code (see staff-codes.js).
  app.post('/api/inventory/items', (req, res) => {
    let created=false;
    const response = replay(req, 'create-item', () => {
      const { name, unit, quantity = 0, threshold = 0, category = 'Other', byPiece = false } = req.body;
      const kind = req.body.kind ?? (/^portions?$/i.test(String(unit).trim()) ? 'portion' : 'ingredient');
      if (typeof name !== 'string' || !name.trim() || name.length > 60 || typeof unit !== 'string' || !unit.trim() || unit.length > 20 || typeof category !== 'string' || category.length > 60) fail('Enter a name, unit and category');
      if (!validQty(quantity) || !validQty(threshold)) fail('Enter valid opening stock and reorder level');
      checkKind(kind, unit.trim(), byPiece);
      if (db.prepare('SELECT 1 FROM inventory_items WHERE lower(name)=lower(?) AND active=1').get(name.trim())) fail('This stock item already exists', 409);
      const at = new Date().toISOString();
      const id = Number(db.prepare('INSERT INTO inventory_items(name,unit,quantity,threshold,category,created_at,updated_at,updated_by,kind,by_piece) VALUES(?,?,0,?,?,?,?,?,?,?)').run(name.trim(),unit.trim(),threshold,category.trim() || 'Other',at,at,req.staff?.name ?? req.role,kind,byPiece?1:0).lastInsertRowid);
      db.prepare('INSERT INTO inventory_baselines VALUES(?,0,?)').run(id, db.prepare('SELECT COALESCE(MAX(id),0) id FROM inventory_log').get().id);
      move(req, id, quantity, 'added', 'Opening balance');
      created=true;
      return resultItem(item(id));
    });
    if(created){
      logActivity(req,'inventory.added',`Added ${response.name} to the inventory (${response.quantity} ${response.unit}, reorder below ${response.threshold} ${response.unit})`);
      announceStock(req, null, item(response.id));
    }
    res.locals.codeDetail=`Added ${response.name}`;res.status(201).json(response);
  });
  app.post('/api/inventory/:id/stock', (req, res) => {
    let before, used = [];
    const response = replay(req, `stock:${req.params.id}`, () => {
      const row = item(Number(req.params.id)); if (!row?.active) fail('Stock item not found', 404);
      version(row, req.body.expectedVersion);
      const { kind, note } = req.body;
      if (!['count','received','prepped','used','waste'].includes(kind)) fail('Choose RS count, IN, prepped, OUT usage or waste');
      if (kind === 'prepped' && row.kind !== 'portion') fail(`${row.name} isn't a portion the kitchen preps`);
      if (kind === 'received' && row.by_piece) fail(`${row.name} is weighed piece by piece. Add the pieces with their weights.`);
      if (['count','used','waste'].includes(kind) && (typeof note !== 'string' || !note.trim())) fail('Enter a reason for this count or OUT entry');
      const amount = convert(req.body.amount, req.body.unit, row);
      if (kind !== 'count' && amount <= 0) fail('Enter an amount above zero');
      const change = kind === 'count' ? qty(amount - row.quantity) : ['received','prepped'].includes(kind) ? amount : -amount;
      // A delivery always goes in, even when sales have taken the balance below zero.
      if (change < 0 && row.quantity + change < 0) fail('Not enough stock. Count the actual stock first.', 409);
      before = move(req,row.id,change,kind,String(note ?? '').slice(0,200),{ waste: kind === 'waste' ? amount : 0 });
      if (kind === 'prepped') used = prep.use(req, row, amount);
      return resultItem(item(row.id));
    });
    if (before) announceStock(req,before,item(response.id));
    for (const was of used) announceStock(req,was,item(was.id));
    res.json(response);
  });
  // The inspector (or the cashier, with a code) sets when an item counts as low.
  app.post('/api/inventory/:id/threshold', (req, res) => {
    let before;
    const response = replay(req, `threshold:${req.params.id}`, () => {
      const row = item(Number(req.params.id)); if (!row?.active) fail('Stock item not found', 404);
      version(row, req.body.expectedVersion);
      const threshold = convert(req.body.threshold, req.body.unit, row);
      db.prepare('UPDATE inventory_items SET threshold=? WHERE id=?').run(threshold, row.id);
      before = move(req, row.id, 0, 'threshold', `Reorder below ${threshold} ${row.unit} (was ${row.threshold})`);
      return resultItem(item(row.id));
    });
    if (before) announceStock(req, before, item(response.id)); res.json(response);
  });
  // What one unit costs to buy, for the stock value, waste, profit and the to-buy list. null clears it.
  app.post('/api/inventory/:id/cost', (req, res) => {
    const response = replay(req, `cost:${req.params.id}`, () => {
      const row = item(Number(req.params.id)); if (!row?.active) fail('Stock item not found', 404);
      version(row, req.body.expectedVersion);
      const cost = req.body.costCents;
      if (cost !== null && (typeof cost !== 'number' || !Number.isFinite(cost) || cost < 0 || cost > 100_000_000)) fail('Enter what one unit costs');
      const saved = cost === null ? null : Math.round(cost * 100) / 100, peso = c => c == null ? 'not set' : `₱${(c / 100).toFixed(2)}`;
      db.prepare('UPDATE inventory_items SET cost_cents=? WHERE id=?').run(saved, row.id);
      move(req, row.id, 0, 'edited', `Cost per ${row.unit} ${peso(row.cost_cents)} → ${peso(saved)}`);
      return resultItem(item(row.id));
    });
    res.locals.codeDetail=`${response.name} cost`;
    storeBroadcast(['inventory','admin','pos']).emit('inventory.updated', {}); res.json(response);
  });
  // End-of-day count: staff type what is on the shelf, for many items at once.
  // No reason and no version: a count is the truth, and the difference is logged.
  // An entry far from the recorded balance is sent back once for a recount.
  app.post('/api/inventory/counts', (req, res) => {
    const changed=[];
    const response = replay(req, 'count-sheet', () => {
      const { entries, confirmed = [] } = req.body;
      if (!Array.isArray(entries) || !entries.length || entries.length > 500 || !Array.isArray(confirmed)) fail('Enter at least one count');
      const seen=new Set(), counts=[], checks=[];
      for (const entry of entries) {
        const row=item(Number(entry?.itemId)); if (!row?.active || seen.has(row.id)) fail('Count each stock item once');
        seen.add(row.id);
        const amount=convert(entry.amount, entry.unit, row);
        const gap=Math.abs(amount-row.quantity), mass=['g','kg'].includes(row.unit);
        const allowed=Math.max(row.quantity*0.25, mass ? (row.unit==='g' ? 200 : 0.2) : 2);
        if (row.quantity > 0 && gap > allowed && !confirmed.includes(row.id)) checks.push({ id:row.id, name:row.name, unit:row.unit, expected:row.quantity, entered:amount });
        counts.push({ row, amount });
      }
      if (checks.length) fail('Some counts are far from the recorded stock. Count them again.', 409, { code:'COUNT_CHECK', checks });
      const differences=[];
      for (const { row, amount } of counts) {
        const before=move(req,row.id,qty(amount-row.quantity),'count','End-of-day count');
        changed.push([before,row.id]);
        if (amount !== row.quantity) differences.push({ id:row.id, name:row.name, unit:row.unit, before:row.quantity, after:amount });
      }
      return { saved:counts.length, differences };
    });
    for (const [before,id] of changed) announceStock(req,before,item(id));
    res.json(response);
  });
  app.get('/api/inventory/sheet', (req, res) => {
    const start = req.query.start ?? today(), days = Number(req.query.days ?? 7);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(start) || !Number.isInteger(days) || days < 1 || days > 31 || Number.isNaN(Date.parse(start))) fail('Choose a valid date and 1–31 days');
    const dates = Array.from({ length: days }, (_, n) => new Date(Date.parse(`${start}T00:00:00Z`) + n * 864e5).toISOString().slice(0,10));
    // Added up by the database, a line per item and day, and only from the first day shown: the stock board asks for this
    // after every order, and the history grows by hundreds of lines a day. Whole thousandths, so nothing drifts.
    // The + makes the database look the days up instead of reading every item's whole history.
    const totals = new Map(), n = 'CAST(ROUND(change*1000) AS INTEGER)';
    for (const l of db.prepare(`SELECT item_id, substr(datetime(at,'+8 hours'),1,10) day, SUM(${n}) total,
        SUM(CASE WHEN change>0 AND kind NOT IN ('count','added','edited') THEN ${n} ELSE 0 END) incoming,
        SUM(CASE WHEN change<0 AND kind NOT IN ('count','edited') THEN -${n} ELSE 0 END) outgoing,
        SUM(CASE WHEN kind IN ('count','added','edited') THEN ${n} ELSE 0 END) adjustment
      FROM inventory_log WHERE at>=? GROUP BY +item_id, day`).all(new Date(`${dates[0]}T00:00:00+08:00`).toISOString())) {
      if (!totals.has(l.item_id)) totals.set(l.item_id, []);
      totals.get(l.item_id).push(l);
    }
    const rows = resultItems(db.prepare('SELECT * FROM inventory_items WHERE active=1 ORDER BY category,id').all()).map(row => {
      const moved = totals.get(row.id) ?? [];
      return { ...row, days: dates.map(date => {
        const day = moved.find(l=>l.day===date), after = moved.reduce((sum,l)=>l.day>date?sum+l.total:sum,0);
        return { date, rs: (scaled(row.quantity)-after)/1000, in: (day?.incoming??0)/1000, out: (day?.outgoing??0)/1000, adjustment: (day?.adjustment??0)/1000 };
      }) };
    });
    res.json({ dates, items: rows, timezone: 'Asia/Manila' });
  });
  app.get('/api/inventory/history', (req,res) => {
    const clauses = ['1=1'], values = [];
    if (req.query.itemId) { clauses.push('l.item_id=?'); values.push(Number(req.query.itemId)); }
    if (req.query.before) { clauses.push('l.id<?'); values.push(Number(req.query.before)); }
    for (const [key,op] of [['from','>='],['to','<=']]) if(req.query[key]) { clauses.push(`substr(datetime(l.at,'+8 hours'),1,10)${op}?`); values.push(req.query[key]); }
    for (const key of ['kind','actor_name','order_id']) if(req.query[key]) { clauses.push(`l.${key}=?`); values.push(req.query[key]); }
    const rows = db.prepare(`SELECT l.*,i.name,COALESCE(l.unit_snapshot,i.unit) unit FROM inventory_log l JOIN inventory_items i ON i.id=l.item_id WHERE ${clauses.join(' AND ')} ORDER BY l.id DESC LIMIT 100`).all(...values);
    res.json({ rows, next: rows.length === 100 ? rows.at(-1).id : null });
  });
  app.get('/api/admin/inventory/reconciliation', (req,res) => res.json(db.prepare('SELECT i.id,i.name,i.quantity,b.quantity baseline,b.log_id FROM inventory_items i JOIN inventory_baselines b ON b.item_id=i.id').all().map(row => {
    const movements = db.prepare('SELECT change FROM inventory_log WHERE item_id=? AND id>?').all(row.id,row.log_id).reduce((n,l)=>n+scaled(l.change),0);
    const expected = (scaled(row.baseline)+movements)/1000;
    return {...row, expected, difference:qty(row.quantity-expected)};
  })));
  app.patch('/api/admin/inventory/:id', (req,res) => {
    const result = replay(req,`configure:${req.params.id}`,()=>{
      const row=item(Number(req.params.id)); if(!row?.active) fail('Stock item not found',404); version(row,req.body.expectedVersion);
      const {name=row.name,unit=row.unit,category=row.category,threshold=row.threshold,conversions=JSON.parse(row.conversions_json),kind=row.kind,byPiece=!!row.by_piece}=req.body;
      if(typeof unit!=='string'||!unit.trim()||unit!==unit.trim()||unit.length>20) fail('Enter the stock unit');
      if(unit!==row.unit) {
        if(used(row.id)) fail('Keep the recorded unit. Add a receiving-unit conversion instead.');
        // "1 per dish" still holds from bottles to cans, but not from pieces to grams.
        const metric=[unit,row.unit].some(u=>['kg','g','L','mL'].includes(u));
        if(metric&&(db.prepare('SELECT 1 FROM menu_recipes WHERE inventory_item_id=? AND qty>0').get(row.id)||db.prepare('SELECT 1 FROM prep_recipes WHERE ingredient_id=? AND qty>0').get(row.id))) fail(`Dishes already take out ${row.name} in ${row.unit}. Take it off its menu links first, then change the unit.`,409);
      }
      if(typeof name!=='string'||!name.trim()||name.length>60||typeof category!=='string'||category.length>60||!validQty(threshold)) fail('Invalid stock settings');
      checkKind(kind,unit,byPiece);
      if(kind==='portion'&&row.kind!=='portion'&&db.prepare('SELECT 1 FROM prep_recipes WHERE ingredient_id=?').get(row.id))fail(`${row.name} is used to prep other portions, so it stays an ingredient`);
      if(!conversions||Array.isArray(conversions)||typeof conversions!=='object'||Object.entries(conversions).some(([k,v])=>!k.trim()||k.length>20||!validQty(v)||v<=0)) fail('Enter valid pack conversion quantities');
      if(Object.keys(conversions).some(k=>k===unit||['kg','g','L','mL'].includes(unit)&&['kg','g','L','mL'].includes(k)))fail('Metric conversions are built in. Use a distinct pack name such as bag or bottle.');
      db.prepare('UPDATE inventory_items SET name=?,unit=?,category=?,threshold=?,conversions_json=?,kind=?,by_piece=? WHERE id=?').run(name.trim(),unit,category,threshold,JSON.stringify(conversions),kind,byPiece?1:0,row.id);
      move(req,row.id,0,'edited',unit===row.unit?'Stock settings updated':`Stock unit ${row.unit} → ${unit}`); return resultItem(item(row.id));
    });
    storeBroadcast(['inventory','admin','pos']).emit('inventory.updated',{});res.json(result);
  });
  // Stop tracking an item; its history stays. The owner does it from the admin panel, the cashier and the inspector
  // from their stock board with their own staff code.
  app.delete(['/api/admin/inventory/:id','/api/inventory/:id'], (req,res) => {
    const row=item(Number(req.params.id)); if(!row?.active) fail('Stock item not found',404);
    if(db.prepare('SELECT 1 FROM menu_recipes WHERE inventory_item_id=?').get(row.id)) fail('Remove this item from recipes before archiving it',409);
    const making=names('SELECT i.name FROM prep_recipes p JOIN inventory_items i ON i.id=p.portion_id WHERE p.ingredient_id=? AND i.active=1',row.id);
    if(making.length) fail(`${row.name} is used to prep ${making.join(', ')}. Take it off that prep list first.`,409);
    const result=replay(req,`archive:${row.id}`,()=>{version(row,req.body.expectedVersion);move(req,row.id,0,'archived','Stopped tracking item');db.prepare('UPDATE inventory_items SET active=0 WHERE id=?').run(row.id);return {ok:true};});
    logActivity(req,'inventory.removed',`Stopped tracking ${row.name} (${row.quantity} ${row.unit} was recorded)`);
    res.locals.codeDetail=`Removed ${row.name}`;
    storeBroadcast(['inventory','admin','pos']).emit('inventory.updated',{});res.json(result);
  });
  app.get(['/api/admin/inventory/setup','/api/inventory/recipe-setup'], (req,res)=>res.json(db.prepare("SELECT id,name,category,price_cents,pricing_mode,sends_to_kitchen,prep_station,unavailable_since IS NULL AS available,stock_mode,recipe_version FROM menu_items WHERE active=1 AND status='approved' ORDER BY category,name").all()));
  app.get(['/api/admin/recipes','/api/inventory/recipes'], (req,res)=>res.json(db.prepare('SELECT r.*,i.name,i.unit FROM menu_recipes r JOIN inventory_items i ON i.id=r.inventory_item_id WHERE i.active=1').all()));
  app.put(['/api/admin/recipes/:menuId','/api/inventory/recipes/:menuId'], (req,res)=>{
    replay(req,`recipe:${req.params.menuId}`,()=>{
      const menu=db.prepare('SELECT * FROM menu_items WHERE id=? AND active=1').get(Number(req.params.menuId));if(!menu)fail('Menu item not found',404);
      if(req.body.expectedVersion!==menu.recipe_version)fail('Recipe changed. Reload before saving.',409);
      const {ingredients,mode}=req.body;
      if(!['recipe','packaged','untracked'].includes(mode)||!Array.isArray(ingredients)||ingredients.length>100)fail('Choose a tracking mode and ingredients');
      if(mode==='packaged'&&ingredients.length!==1||mode==='recipe'&&!ingredients.length||mode==='untracked'&&ingredients.length)fail('Packaged items need one stock link; recipes need ingredients; untracked items need none');
      const seen=new Set();
      for(const r of ingredients){const stock=item(r.inventoryItemId);if(!stock?.active||seen.has(stock.id)||!validQty(r.qty)||mode==='packaged'&&r.qty<=0||!['portion','kg'].includes(r.basis??'portion'))fail('Choose each ingredient once with a valid quantity');seen.add(stock.id);if(r.basis==='kg'&&menu.price_cents!==0)fail('Weight-based recipes require a menu item with entered portion weight');}
      db.prepare('DELETE FROM menu_recipes WHERE menu_item_id=?').run(menu.id);
      for(const r of ingredients)db.prepare('INSERT INTO menu_recipes(menu_item_id,inventory_item_id,qty,basis) VALUES(?,?,?,?)').run(menu.id,r.inventoryItemId,r.qty,r.basis??'portion');
      db.prepare('UPDATE menu_items SET stock_mode=?,recipe_version=recipe_version+1 WHERE id=?').run(mode,menu.id);
      logActivity(req,'menu.recipe',`Updated stock recipe for ${menu.name} (${mode})`);res.locals.codeDetail=menu.name;
      return {ok:true};
    });storeBroadcast(['inventory','admin','pos']).emit('inventory.updated',{});res.json({ok:true});
  });
  // A sale is never refused for stock. A balance sold below zero is flagged
  // "needs count" and the next physical count corrects it.
  function checkArchived(changes) {
    for(const [id,change] of changes){const row=item(id);if(change<0&&!row.active)fail(`${row.name} is archived. Use a new order with an active stock recipe.`,409);}
  }
  // Stock freed by a reduced or voided order, when staff gave no explicit
  // split: it goes back only if it was never prepared. Drinks and other lines
  // that skip the kitchen return; a kitchen line returns only before that dish was started, whatever else on the
  // ticket is cooking.
  function unprepared(was,line) {
    if(!line)return false;
    if(!line.sends_to_kitchen)return true;
    return ['new','preparing'].includes(was?.kitchenStatus)&&!line.kitchen_started_at&&!(line.ready_qty>0);
  }
  function reconcile(req,orderId,items,note,beforeItems,was) {
    // Historical orders continue using their captured recipe accounting.
    const tracked=db.prepare('SELECT 1 FROM inventory_order_tracking WHERE order_id=?').get(orderId);
    const historical=db.prepare('SELECT 1 FROM order_recipe_menus WHERE order_id=?').get(orderId);
    if(!tracked&&(historical||beforeItems?.length))return reconcileHistorical(req,orderId,items,note,beforeItems??[],was);
    db.prepare('INSERT OR IGNORE INTO inventory_order_tracking VALUES(?)').run(orderId);
    const lines=items.length?db.prepare('SELECT * FROM order_items WHERE order_id=?').all(orderId):[];
    for(const line of lines){
      if(db.prepare('SELECT 1 FROM inventory_line_capture WHERE order_id=? AND line_id=?').get(orderId,line.id))continue;
      const recipes=db.prepare('SELECT r.*,i.active FROM menu_recipes r JOIN inventory_items i ON i.id=r.inventory_item_id WHERE menu_item_id=?').all(line.menu_item_id);
      for(const r of recipes){if(!r.active)fail('A recipe uses archived stock. Update the recipe before ordering.',409);db.prepare('INSERT INTO inventory_line_usage(order_id,line_id,item_id,recipe_json,required) VALUES(?,?,?,?,0)').run(orderId,line.id,r.inventory_item_id,JSON.stringify({qty:r.qty,basis:r.basis}));}
      db.prepare('INSERT INTO inventory_line_capture VALUES(?,?)').run(orderId,line.id);
    }
    const actions=[],changes=new Map();
    for(const usage of db.prepare('SELECT * FROM inventory_line_usage WHERE order_id=?').all(orderId)){
      const line=lines.find(l=>l.id===usage.line_id),recipe=JSON.parse(usage.recipe_json);
      if(line&&recipe.basis==='kg'&&!(line.weight_value>0))fail(`Enter the actual weight for ${line.name}`);
      const required=line?qty(recipe.qty*line.qty*(recipe.basis==='kg'?line.weight_value*(line.weight_unit==='g'?0.001:1):1)):0;
      let change=qty(usage.required-required),waste=0;
      // An edit sends a changed line back to "waiting". What was already cooked of it is remembered, and never goes
      // back on the shelf when the line is reduced or voided later.
      const wasLine=was?.items?.find(l=>l.id===usage.line_id),begun=l=>!!l.kitchen_started_at||l.ready_qty>0;
      const cooked=line&&wasLine?.sends_to_kitchen&&begun(wasLine)&&!begun(line)?Math.min(usage.required,required):Math.min(usage.cooked,required);
      if(cooked!==usage.cooked)db.prepare('UPDATE inventory_line_usage SET cooked=? WHERE order_id=? AND line_id=? AND item_id=?').run(cooked,orderId,usage.line_id,usage.item_id);
      if(change>0){
        const disposition=req.body?.stockReturns?.find(r=>r.lineId===usage.line_id&&r.inventoryItemId===usage.item_id);
        if(!disposition) { const back=unprepared(was,wasLine)?Math.min(change,qty(Math.max(0,usage.required-usage.cooked))):0;waste=qty(change-back);change=back; }
        else {
          if(!validQty(disposition.quantity)||disposition.quantity>change)fail('Returned stock cannot exceed the removed quantity');
          if(typeof req.body.stockReason!=='string'||!req.body.stockReason.trim())fail('Enter a stock return / waste reason');
          waste=qty(change-disposition.quantity);change=disposition.quantity;
        }

      }
      if(required!==usage.required)actions.push({usage,required,change,waste});
      changes.set(usage.item_id,qty((changes.get(usage.item_id)??0)+change));
    }
    checkArchived(changes);
    pieces.settle(req,orderId,lines,(lineId,itemId)=>actions.some(a=>a.usage.line_id===lineId&&a.usage.item_id===itemId&&a.change>0&&!a.waste));
    const changed=new Map();
    for(const a of actions){const {usage}=a;if(!changed.has(usage.item_id))changed.set(usage.item_id,item(usage.item_id));
      move(req,usage.item_id,a.change,a.change<0?'sold':a.change>0?'returned':'cancelled_waste',`${note}${req.body.stockReason?' · '+req.body.stockReason:''}`,{orderId,lineId:usage.line_id,waste:a.waste});
      db.prepare('UPDATE inventory_line_usage SET required=? WHERE order_id=? AND line_id=? AND item_id=?').run(a.required,orderId,usage.line_id,usage.item_id);
    }
    return ()=>{for(const [id,before] of changed)announceStock(req,before,item(id));};
  }
  function reconcileHistorical(req,orderId,items,note,beforeItems,was) {
    // Legacy receipts captured totals by menu, not individual portions. Keep
    // those exact quantities; never infer a historical weight or new recipe.
    const counts=new Map();for(const line of items)counts.set(line.menu_item_id,(counts.get(line.menu_item_id)??0)+line.qty);
    const captured=new Set(db.prepare('SELECT menu_item_id FROM order_recipe_menus WHERE order_id=?').all(orderId).map(r=>r.menu_item_id));
    for(const [menuId] of counts)if(!captured.has(menuId)){
      db.prepare('INSERT INTO order_recipe_menus VALUES(?,?)').run(orderId,menuId);
      if(beforeItems.some(l=>l.menu_item_id===menuId))continue;
      const recipes=db.prepare('SELECT * FROM menu_recipes WHERE menu_item_id=?').all(menuId);
      if(recipes.some(r=>r.basis==='kg'))fail('Add weight-tracked portions as a new order; this historical receipt has no portion snapshots',409);
      for(const r of recipes)db.prepare('INSERT INTO order_recipe_usage VALUES(?,?,?,?,0)').run(orderId,menuId,r.inventory_item_id,r.qty);
    }
    const actions=[],changes=new Map();
    for(const u of db.prepare('SELECT * FROM order_recipe_usage WHERE order_id=?').all(orderId)){
      const count=counts.get(u.menu_item_id)??0;let change=qty((u.sold_qty-count)*u.per_item),waste=0;
      if(change>0){const disposition=req.body?.stockReturns?.find(r=>r.lineId===-u.menu_item_id&&r.inventoryItemId===u.inventory_item_id);
        if(!disposition){const prior=(was?.items??beforeItems).filter(l=>l.menu_item_id===u.menu_item_id);if(!prior.length||!prior.every(l=>unprepared(was,l))){waste=change;change=0;}}
        else{if(!validQty(disposition.quantity)||disposition.quantity>change||!req.body.stockReason?.trim())fail('Enter a valid returned quantity and reason');waste=qty(change-disposition.quantity);change=disposition.quantity;}
      }
      if(count!==u.sold_qty)actions.push({u,count,change,waste});changes.set(u.inventory_item_id,qty((changes.get(u.inventory_item_id)??0)+change));
    }
    checkArchived(changes);const changed=new Map();
    for(const a of actions){const id=a.u.inventory_item_id;if(!changed.has(id))changed.set(id,item(id));move(req,id,a.change,a.change<0?'sold':a.change>0?'returned':'cancelled_waste',`${note} · historical recipe${req.body.stockReason?' · '+req.body.stockReason:''}`,{orderId,waste:a.waste});db.prepare('UPDATE order_recipe_usage SET sold_qty=? WHERE order_id=? AND menu_item_id=? AND inventory_item_id=?').run(a.count,orderId,a.u.menu_item_id,id);}
    return ()=>{for(const [id,before] of changed)announceStock(req,before,item(id));};
  }
  // Takes what these lines use out of stock at once, outside any sale (On the house). Call inside a transaction;
  // call the returned function after it to tell the screens.
  function takeOut(req,lines,kind,note) {
    const changed=new Map();
    for(const line of lines)pieces.giveAway(req,line.piece_id,note);
    for(const line of lines)for(const r of db.prepare('SELECT r.* FROM menu_recipes r JOIN inventory_items i ON i.id=r.inventory_item_id WHERE r.menu_item_id=? AND i.active=1').all(line.menu_item_id)) {
      const kilos=line.weight_unit==='g'?line.weight_value/1000:line.weight_value;
      const used=qty(r.qty*line.qty*(r.basis==='kg'?kilos??0:1));if(!used)continue;
      const before=move(req,r.inventory_item_id,-used,kind,note);
      if(!changed.has(r.inventory_item_id))changed.set(r.inventory_item_id,before);
    }
    return ()=>{for(const [id,before] of changed)announceStock(req,before,item(id));};
  }
  return {reconcile,takeOut,pickPiece:pieces.pick};
}

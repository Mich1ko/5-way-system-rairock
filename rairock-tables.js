import { diningMetrics } from './dining-domain.js';
import { inParts, manilaRange } from './kpi-report.js';
import { tableBillRevision } from './table-bill.js';
import { PAYMENT_METHODS } from './payment.js';
import { RAIROCK_FLOOR, RAIROCK_SKETCH_TABLES, rairockTableSize } from './rairock-floor-plan.js';
import { initTableParties } from './table-parties.js';

export function initRairockTables(db) {
 db.exec(`CREATE TABLE IF NOT EXISTS floor_tables (id INTEGER PRIMARY KEY, name TEXT NOT NULL, seats INTEGER NOT NULL DEFAULT 4, x REAL NOT NULL, y REAL NOT NULL, w REAL NOT NULL, h REAL NOT NULL, active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL);`);
 // A waiter's bill request waits on the table until the cashier bills it out or dismisses it.
 const tableColumns=new Set(db.prepare('PRAGMA table_info(floor_tables)').all().map(c=>c.name));
 // `freed_at`: when the last guests left it (paid, moved or called off), by this server's clock. `joined_at`: when it was joined.
 for(const key of ['bill_requested_at','bill_request_method','bill_requested_by','freed_at','joined_at'])if(!tableColumns.has(key))db.exec('ALTER TABLE floor_tables ADD COLUMN '+key+' TEXT');
 initTableParties(db);
 if(!tableColumns.has('joined_at'))db.prepare('UPDATE floor_tables SET joined_at=? WHERE join_group IS NOT NULL').run(new Date().toISOString());
 const columns=new Set(db.prepare('PRAGMA table_info(orders)').all().map(c=>c.name));
 for(const [key,type] of Object.entries({table_id:'INTEGER',table_name:'TEXT',guests:'INTEGER',customer_tag:'TEXT',seated_at:'TEXT',billed_out_at:'TEXT',received_at:'TEXT',till_slip:'INTEGER'}))if(!columns.has(key))db.exec('ALTER TABLE orders ADD COLUMN '+key+' '+type);
 const seeded=db.prepare("SELECT value FROM settings WHERE key = 'rairock_floor_seed_v1'").get();
 if(!seeded){
  db.exec('SAVEPOINT floor_seed');
  try {
   if(!db.prepare('SELECT 1 FROM floor_tables LIMIT 1').get()){
    const insert=db.prepare('INSERT INTO floor_tables (name,seats,x,y,w,h,created_at) VALUES (?,?,?,?,?,?,?)');
    for(const t of RAIROCK_SKETCH_TABLES)insert.run(t.name,t.seats,t.x,t.y,t.w,t.h,new Date().toISOString());
   }
   db.prepare("INSERT INTO settings (key,value) VALUES ('rairock_floor_seed_v1','1')").run();
   db.exec('RELEASE floor_seed');
  }catch(e){db.exec('ROLLBACK TO floor_seed; RELEASE floor_seed');throw e;}
 }
 // Upgrade the original ten placeholder tables once, keeping their IDs and receipts.
 // A room with custom names, capacities, or additional active tables stays editable as-is.
 if(!db.prepare("SELECT value FROM settings WHERE key = 'rairock_floor_sketch_v1'").get()){
  db.exec('SAVEPOINT floor_sketch');
  try {
   const current=db.prepare('SELECT * FROM floor_tables WHERE active=1 ORDER BY id').all();
   const placeholders=current.length===10 && current.every((t,i)=>t.name===`Table ${i+1}` && t.seats===4);
   if(placeholders){
    const update=db.prepare('UPDATE floor_tables SET seats=?,x=?,y=?,w=?,h=? WHERE id=?');
    const insert=db.prepare('INSERT INTO floor_tables (name,seats,x,y,w,h,created_at) VALUES (?,?,?,?,?,?,?)');
    for(const [i,t] of RAIROCK_SKETCH_TABLES.entries()){
     if(i<current.length)update.run(t.seats,t.x,t.y,t.w,t.h,current[i].id);
     else insert.run(t.name,t.seats,t.x,t.y,t.w,t.h,new Date().toISOString());
    }
   }
   db.prepare("INSERT INTO settings (key,value) VALUES ('rairock_floor_sketch_v1','1')").run();
   db.exec('RELEASE floor_sketch');
  }catch(e){db.exec('ROLLBACK TO floor_sketch; RELEASE floor_sketch');throw e;}
 }
 // Correct the first sketch's blanket six-seat assumption without moving tables
 // or changing IDs. Later capacity edits are retained on subsequent restarts.
 if(!db.prepare("SELECT value FROM settings WHERE key = 'rairock_floor_sketch_v3'").get()){
  db.exec('SAVEPOINT floor_sketch_capacity');
  try {
   const find=db.prepare('SELECT * FROM floor_tables WHERE name=? AND active=1');
   const update=db.prepare('UPDATE floor_tables SET seats=?,w=?,h=? WHERE id=?');
   const previousSketch=RAIROCK_SKETCH_TABLES.slice(0,25).every(t=>find.get(t.name));
   if(previousSketch)for(const expected of RAIROCK_SKETCH_TABLES){
    const current=find.get(expected.name);
    if(!current && expected.name==='Table 26'){
     db.prepare('INSERT INTO floor_tables(name,seats,x,y,w,h,created_at) VALUES (?,?,?,?,?,?,?)')
      .run(expected.name,expected.seats,expected.x,expected.y,expected.w,expected.h,new Date().toISOString());
     continue;
    }
    if(!current || current.seats!==6 || expected.seats===6)continue;
    const originalShape=(current.w===100 && current.h===64) || (current.w===80 && current.h===64);
    update.run(expected.seats,originalShape?expected.w:current.w,originalShape?expected.h:current.h,current.id);
   }
   db.prepare("INSERT INTO settings (key,value) VALUES ('rairock_floor_sketch_v3','1')").run();
   db.exec('RELEASE floor_sketch_capacity');
  }catch(e){db.exec('ROLLBACK TO floor_sketch_capacity; RELEASE floor_sketch_capacity');throw e;}
 }
 // Spread the sketch up to the tent boundary and standardize sizes once. Keep table IDs, seat
 // counts, and receipts; later owner adjustments remain untouched on restart.
 if(!db.prepare("SELECT value FROM settings WHERE key = 'rairock_floor_sketch_v5'").get()){
  db.exec('SAVEPOINT floor_sketch_geometry');
  try {
   const find=db.prepare('SELECT * FROM floor_tables WHERE name=? AND active=1');
   if(RAIROCK_SKETCH_TABLES.every(t=>find.get(t.name))){
    const update=db.prepare('UPDATE floor_tables SET x=?,y=?,w=?,h=? WHERE id=?');
    for(const expected of RAIROCK_SKETCH_TABLES){
     const current=find.get(expected.name);
     if(current.seats===expected.seats)update.run(expected.x,expected.y,expected.w,expected.h,current.id);
    }
   }
   db.prepare("INSERT INTO settings (key,value) VALUES ('rairock_floor_sketch_v5','1')").run();
   db.exec('RELEASE floor_sketch_geometry');
  }catch(e){db.exec('ROLLBACK TO floor_sketch_geometry; RELEASE floor_sketch_geometry');throw e;}
 }
}

export function registerRairockTables({app,db,requireRole,SELLERS,receiptLabel,dayRange,money,logActivity,storeBroadcast,attachItems,taxRate=0}) {
const tableSize = rairockTableSize;
// Resizes a table about its centre, so it stays where it was on the map.
function resized(t, seats = t.seats) {
  const { w, h } = tableSize(seats, t.h > t.w);
  return { w, h, x: Math.max(26, Math.min(RAIROCK_FLOOR.width - w - 26, Math.round(t.x + (t.w - w) / 2))), y: Math.max(26, Math.min(RAIROCK_FLOOR.height - h - 26, Math.round(t.y + (t.h - h) / 2))) };
}
// ---------- Tables ----------

// Receipts rung up today for a table that hasn't billed out yet. A paid party left open overnight
// doesn't keep the table busy after 5 the next morning. `tableId` is one table or several (joined tables).
function openTableOrders(tableId = null) {
  const [from] = dayRange(), ids = tableId == null ? null : [].concat(tableId);
  return db.prepare(
    `SELECT * FROM orders WHERE status IN ('paid','open') AND table_id IS NOT NULL AND billed_out_at IS NULL AND (status='open' OR created_at >= ?)
       ${ids ? `AND table_id IN (${ids.map(() => '?').join(', ')})` : ''} ORDER BY created_at, id`
  ).all(from, ...(ids ?? []));
}

// Joined tables pay one bill (see table-parties.js). A table on its own is a group of one.
function groupIds(tableId) {
  const t = db.prepare('SELECT id, join_group FROM floor_tables WHERE id = ?').get(Number(tableId));
  if (!t) return [];
  return t.join_group ? db.prepare('SELECT id FROM floor_tables WHERE join_group = ? AND active = 1 ORDER BY id').all(t.join_group).map((r) => r.id) : [t.id];
}
const byName = (a, b) => a.localeCompare(b, undefined, { numeric: true });
const groupName = (ids) => ids.map((id) => db.prepare('SELECT name FROM floor_tables WHERE id = ?').get(id)?.name).filter(Boolean).sort(byName).join(' + ');
function setGroup(ids, group) { const set = db.prepare('UPDATE floor_tables SET join_group = ?, joined_at = ? WHERE id = ?'), at = group ? new Date().toISOString() : null; for (const id of ids) set.run(group, at, id); }
// One table leaves its joined bill; a single table left behind is on its own again too.
function leaveGroup(id) { const rest = groupIds(id).filter((other) => other !== id); setGroup(rest.length > 1 ? [id] : [id, ...rest], null); }

// Each party carries its bill as /api/tables/:id/bill returns it, so a till that loses
// its connection can still bill the table out from the copy it last loaded.
function diningTables(withBills = false) {
  const open = new Map(), rows = openTableOrders(), withItems = withBills ? attachItems(rows) : [], asOf = new Date().toISOString();
  for (const o of rows) {
    const party = open.get(o.table_id) ?? { seated_at: o.seated_at ?? o.created_at, guests: 0, customer_tag: null, total_cents: 0, unpaid_cents:0, receipts: [], kitchen: { waiting: 0, preparing: 0, ready: 0, total: 0, status: 'none' } };
    party.guests = Math.max(party.guests, o.guests ?? 0);
    party.customer_tag = party.customer_tag ?? o.customer_tag;
    party.total_cents += o.total_cents; if(o.status==='open')party.unpaid_cents+=o.total_cents;
    party.receipts.push({ id: o.id, status:o.status, label: receiptLabel(o), total_cents: o.total_cents, created_at: o.created_at });
    if (['new', 'preparing', 'ready'].includes(o.kitchen_status) && (o.seated_at ?? o.created_at) === party.seated_at) {
      const key = o.kitchen_status === 'new' ? 'waiting' : o.kitchen_status;
      party.kitchen[key]++;
      party.kitchen.total++;
    }
    const k = party.kitchen;
    k.status = !k.total ? 'none' : k.ready === k.total ? 'ready' : k.ready ? 'partly_ready' : k.preparing ? 'preparing' : 'waiting';
    open.set(o.table_id, party);
  }
  // Takeout tabs are listed only while they have an order on them.
  const tables = db.prepare('SELECT * FROM floor_tables WHERE active = 1 ORDER BY id').all().filter((t) => t.kind !== 'takeout' || open.has(t.id));
  const joined = (t) => (t.join_group ? tables.filter((o) => o.join_group === t.join_group) : [t]);
  // Joined tables carry the same bill: everyone's orders.
  if (withBills) for (const t of tables) {
    const party = open.get(t.id); if (!party) continue;
    const ids = joined(t).map((o) => o.id), orders = withItems.filter((o) => ids.includes(o.table_id));
    party.bill = { orders, revision: tableBillRevision(orders), taxRate, as_of: asOf };
  }
  return tables
    .map(({ bill_requested_at, bill_request_method, bill_requested_by, freed_at, joined_at, join_group, ...t }) => {
      const party = open.get(t.id) ?? null, group = joined({ ...t, join_group });
      return { ...t, group: group.length > 1 ? { id: join_group, tables: group.map((o) => ({ id: o.id, name: o.name })).sort((a, b) => byName(a.name, b.name)) } : null,
        party, bill_request: party && bill_requested_at ? { at: bill_requested_at, method: bill_request_method ?? 'cash', by: bill_requested_by } : null };
    });
}

const announceTables = () => storeBroadcast(['pos', 'waiter', 'kitchen', 'admin']).emit('tables.updated');
const clearBillRequest = (id) => db.prepare('UPDATE floor_tables SET bill_requested_at = NULL, bill_request_method = NULL, bill_requested_by = NULL WHERE id = ?').run(id);
// Paid and gone: the tables' bill requests clear, joined tables come apart, and a takeout tab goes away.
function freeTables(ids, at = new Date().toISOString()) {
  for (const id of ids) { clearBillRequest(id); db.prepare("UPDATE floor_tables SET freed_at = ?, active = CASE WHEN kind = 'takeout' THEN 0 ELSE active END WHERE id = ?").run(at, id); }
  if (ids.length > 1) setGroup(ids, null);
  closeMoves(ids, at);
}
// A waiter's request to move the guests of a table that has emptied is over: approved later, it would move the next ones.
function closeMoves(ids, at) {
  const close = db.prepare("UPDATE table_moves SET status = 'replaced', closed_at = ? WHERE status = 'waiting' AND from_table_id = ?");
  if (ids.reduce((n, id) => n + Number(close.run(at, id).changes), 0)) storeBroadcast(['pos', 'waiter', 'admin']).emit('requests.updated');
}
// The first order of a party. Whatever an earlier party left on the table without ever being billed out (paid at the
// till and forgotten overnight) isn't theirs: its bill request, and tables joined before today. Tables joined today
// while they were still free are waiting for these guests, so those stay joined.
function startParty(tableId) {
  const ids = groupIds(tableId);
  if (openTableOrders(ids).length) return;
  for (const id of ids) clearBillRequest(id);
  const own = db.prepare('SELECT join_group, joined_at FROM floor_tables WHERE id = ?').get(Number(tableId));
  if (own?.join_group && (own.joined_at ?? '') < dayRange()[0]) setGroup(ids, null);
}
// A takeout tab whose last order was paid or cancelled on its own (from Receipts) has nothing left to bill out.
function releasePaidTakeout(tableId) {
  const tab = tableId && db.prepare("SELECT * FROM floor_tables WHERE id = ? AND kind = 'takeout' AND active = 1").get(tableId);
  if (!tab || openTableOrders(tab.id).some((o) => o.status === 'open')) return;
  db.prepare("UPDATE orders SET billed_out_at = COALESCE(billed_out_at, ?) WHERE table_id = ? AND status = 'paid'").run(new Date().toISOString(), tab.id);
  freeTables([tab.id]);
}

// An order at a table was called off. With nothing left on the bill the table is free again; otherwise a bill request
// on a table with no more orders of its own moves to one of the joined tables that has some.
function releaseEmptied(tableId) {
  const ids = groupIds(tableId), left = openTableOrders(ids);
  if (!left.length) return freeTables(ids);
  const own = db.prepare('SELECT * FROM floor_tables WHERE id = ?').get(Number(tableId));
  if (!own || left.some((o) => o.table_id === own.id)) return;
  closeMoves([own.id], new Date().toISOString());
  if (!own.bill_requested_at) return;
  db.prepare('UPDATE floor_tables SET bill_requested_at = ?, bill_request_method = ?, bill_requested_by = ? WHERE id = ? AND bill_requested_at IS NULL')
    .run(own.bill_requested_at, own.bill_request_method, own.bill_requested_by, left[0].table_id);
  clearBillRequest(own.id);
}

// Waiter: the guests asked for the bill and said how they'll pay. The cashier's till shows it as a chip;
// tapping it opens bill out with that payment method picked. Waiters still can't take payment.
app.post('/api/tables/:id/request-bill', requireRole('waiter'), (req, res) => {
  const table = db.prepare('SELECT * FROM floor_tables WHERE id = ? AND active = 1').get(Number(req.params.id));
  if (!table) return res.status(404).json({ error: 'Table not found' });
  const open = openTableOrders(groupIds(table.id));
  if (!open.length) return res.status(409).json({ error: `${table.name} has no orders to bill` });
  // A joined table with nothing ordered on it: the request goes on the table of the group that has the orders.
  const asks = open.some((o) => o.table_id === table.id) ? table.id : open[0].table_id;
  const method = req.body?.paymentMethod ?? 'cash';
  if (!Object.hasOwn(PAYMENT_METHODS, method)) return res.status(400).json({ error: 'Choose cash, card or QR' });
  db.prepare('UPDATE floor_tables SET bill_requested_at = ?, bill_request_method = ?, bill_requested_by = ? WHERE id = ?')
    .run(new Date().toISOString(), method, req.staff?.name ?? null, asks);
  logActivity(req, 'table.bill_requested', `${table.name} asked for the bill · paying by ${PAYMENT_METHODS[method]}`);
  announceTables();
  res.json({ ok: true });
});

// Cashier: hide a bill request without billing the table out (asked by mistake, or handled already).
app.post('/api/tables/:id/bill-request/dismiss', requireRole('pos'), (req, res) => {
  for (const id of groupIds(req.params.id)) clearBillRequest(id);
  announceTables();
  res.json({ ok: true });
});

app.get('/api/tables', requireRole(...SELLERS, 'kitchen'), (req, res) => res.json(diningTables(req.role === 'pos' || req.role === 'admin')));

// Cashier: the party paid up and left. The table is free and its receipts get the exit time.
// Bill out is the cashier tablet's job only (and the owner's); waiters cannot free a table.
app.post('/api/tables/:id/bill-out', requireRole('pos'), (req, res) => {
  const table = db.prepare('SELECT * FROM floor_tables WHERE id = ?').get(Number(req.params.id));
  if (!table) return res.status(404).json({ error: 'Table not found' });
  const ids = groupIds(table.id), open = openTableOrders(ids), name = groupName(ids) || table.name;
  if (!open.length) return res.status(409).json({ error: `${table.name} is already free` });
  if(open.some(o=>o.status==='open'))return res.status(409).json({error:'This table has unpaid orders. Take payment before releasing it.'});
  const now = new Date().toISOString();
  const stay = Math.round((Date.parse(now) - Date.parse(open[0].seated_at ?? open[0].created_at)) / 60000);
  db.exec('BEGIN');
  try {
    const mark = db.prepare('UPDATE orders SET billed_out_at = ? WHERE id = ?');
    for (const o of open) mark.run(now, o.id);
    freeTables(ids);
    logActivity(req, 'table.billed_out',
      `${name} billed out after ${stay} min · ${open.map((o) => `#${receiptLabel(o)}`).join(', ')} · ${money(open.reduce((n, o) => n + o.total_cents, 0))}`);
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
  announceTables();
  res.json({ ok: true });
});

function tableProblem({ name, seats }, ignoreId = 0) {
  if (typeof name !== 'string' || !name.trim() || name.trim().length > 30) return 'Table name must be 1–30 characters';
  if (!Number.isInteger(seats) || seats < 1 || seats > 50) return 'Seats must be 1–50';
  if (db.prepare('SELECT 1 FROM floor_tables WHERE lower(name) = lower(?) AND id != ? AND active = 1').get(name.trim(), ignoreId)) {
    return `There is already a table called "${name.trim()}"`;
  }
  return null;
}
const onMap = (n, max) => typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= max;

app.get('/api/admin/tables', (req, res) => res.json(diningTables().filter((t) => t.kind !== 'takeout')));

// Owner: a new table appears in the open upper area, ready to be dragged into place.
app.post('/api/admin/tables', (req, res) => {
  const name = req.body?.name, seats = Number(req.body?.seats);
  const problem = tableProblem({ name, seats });
  if (problem) return res.status(400).json({ error: problem });
  const id = Number(db.prepare('INSERT INTO floor_tables (name, seats, x, y, w, h, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(name.trim(), seats, 500, 160, tableSize(seats).w, tableSize(seats).h, new Date().toISOString()).lastInsertRowid);
  logActivity(req, 'table.added', `Added ${name.trim()} (${seats} seats)`);
  announceTables();
  res.status(201).json(db.prepare('SELECT * FROM floor_tables WHERE id = ?').get(id));
});

// Owner: rename, change seats, or move a table on the map.
app.patch('/api/admin/tables/:id', (req, res) => {
  const table = db.prepare('SELECT * FROM floor_tables WHERE id = ? AND active = 1').get(Number(req.params.id));
  if (!table) return res.status(404).json({ error: 'Table not found' });
  const next = { ...table, ...req.body, seats: req.body?.seats === undefined ? table.seats : Number(req.body.seats) };
  const problem = tableProblem(next, table.id);
  if (problem) return res.status(400).json({ error: problem });
  if (!onMap(next.x, RAIROCK_FLOOR.width - table.w - 26) || next.x < 26 || !onMap(next.y, RAIROCK_FLOOR.height - table.h - 26) || next.y < 26) return res.status(400).json({ error: 'Table is off the map' });
  // Capacity changes use the same dimensions as the sketch's tables.
  const shape = next.seats === table.seats ? { ...next, w: table.w, h: table.h } : { ...next, ...resized({ ...table, x: next.x, y: next.y }, next.seats) };
  db.prepare('UPDATE floor_tables SET name = ?, seats = ?, x = ?, y = ?, w = ?, h = ? WHERE id = ?')
    .run(next.name.trim(), next.seats, Math.round(shape.x), Math.round(shape.y), shape.w, shape.h, table.id);
  if (next.name.trim() !== table.name || next.seats !== table.seats) {
    logActivity(req, 'table.edited', `${table.name} (${table.seats} seats) → ${next.name.trim()} (${next.seats} seats)`);
  }
  announceTables();
  res.json(db.prepare('SELECT * FROM floor_tables WHERE id = ?').get(table.id));
});

// Owner: remove a table. Past receipts keep the table's name.
app.delete('/api/admin/tables/:id', (req, res) => {
  const table = db.prepare('SELECT * FROM floor_tables WHERE id = ? AND active = 1').get(Number(req.params.id));
  if (!table) return res.status(404).json({ error: 'Table not found' });
  if (openTableOrders(table.id).length) return res.status(409).json({ error: `${table.name} has guests. Bill them out first.` });
  leaveGroup(table.id);
  db.prepare('UPDATE floor_tables SET active = 0 WHERE id = ?').run(table.id);
  logActivity(req, 'table.removed', `Removed ${table.name}`);
  announceTables();
  res.json({ ok: true });
});


  // `madeAt`: when the order was made by this server's clock, however far off the tablet's clock is (`clockError`).
  function orderTable(input, rungUpAt, madeAt = Date.parse(rungUpAt), clockError = 0) {
    if (input == null) return null;
    const table = db.prepare('SELECT * FROM floor_tables WHERE id = ? AND active = 1').get(Number(input.tableId));
    if (!table) throw new Error('That table no longer exists');
    if (!Number.isInteger(input.guests) || input.guests < 1 || input.guests > 50) throw new Error('Guests must be 1-50');
    if (input.customerTag != null && !['vip','repeat'].includes(input.customerTag)) throw new Error('Invalid customer tag');
    const said = Date.parse(input.seatedAt ?? rungUpAt), right = input.seatedAt == null ? said : said + clockError;
    if (!Number.isFinite(said)) throw new Error('Invalid seating time');
    // The party's own seating time: this server's when the tablet had it from here, or else the tablet's, put right. The
    // clock's error is rounded to minutes, so a second order can come out a minute off the first.
    const times = [...new Set([said, right, ...(clockError ? [right - 60_000, right + 60_000] : [])])].map((t) => new Date(t).toISOString());
    // An order held up on a tablet can arrive after its guests paid and left. It mustn't land on the next guests' bill.
    // A party that paid and wasn't billed out has left once the till's day is over (see openTableOrders).
    const find = db.prepare(`SELECT SUM(status IN ('open','paid') AND NOT gone) AS here, SUM(status IN ('open','paid') AND gone) AS billed, COUNT(*) AS n
      FROM (SELECT status, billed_out_at IS NOT NULL OR status = 'paid' AND created_at < ? AS gone FROM orders WHERE table_id = ? AND seated_at = ?)`);
    const [today] = dayRange(), look = (t) => find.get(today, table.id, t), seatedAt = times.find((t) => look(t).n), party = seatedAt ? look(seatedAt) : null;
    const gone = () => { throw Object.assign(new Error(`The guests this order was for have already left ${table.name}. Choose the table again to order for the guests there now.`), { status: 409 }); };
    // Nothing of theirs is here any more, or not yet. (An order called off leaves them seated, ready to order again.)
    if (!party?.here) {
      // They moved to another table meanwhile, or this order was made before the last guests here left.
      const moved = db.prepare(`SELECT table_name, billed_out_at FROM orders WHERE seated_at IN (${times.map(() => '?').join(', ')}) AND instr(moved_from, ',' || ? || ',') AND status IN ('open','paid') ORDER BY billed_out_at IS NULL DESC, id DESC LIMIT 1`).get(...times, String(table.id));
      if (moved && !moved.billed_out_at) throw Object.assign(new Error(`The guests this order was for have moved to ${moved.table_name}. Choose ${moved.table_name} to add it to their bill.`), { status: 409 });
      if (moved || party?.billed || table.freed_at && madeAt < Date.parse(table.freed_at)) gone();
      if (!seatedAt && (right > Date.parse(rungUpAt) + 300_000 || right < Date.parse(rungUpAt) - 172_800_000)) throw new Error('Invalid seating time');
    }
    // A takeout tab has no seats, so it isn't counted as guests.
    return { ...table, guests: table.kind === 'takeout' ? null : input.guests, customerTag: input.customerTag??null, seatedAt: seatedAt ?? new Date(right).toISOString() };
  }

  app.get('/api/admin/table-metrics', requireRole('admin'), (req,res,next)=>{(async()=>{
   const range=manilaRange(String(req.query.from??''),String(req.query.to??''));
   if(!range)return res.status(400).json({error:'Choose a range of up to 366 days'});
   const {start,end,days}=range,visits={};
   // A party is seated at most two days before its receipts are rung up (see orderTable), so only nearby receipts can belong to these dates.
   const paid=db.prepare("SELECT * FROM orders WHERE table_id IS NOT NULL AND table_id NOT IN (SELECT id FROM floor_tables WHERE kind = 'takeout') AND status = 'paid' AND created_at >= ? AND created_at < ? ORDER BY created_at,id");
   for await(const part of inParts(range.previousStart-300000,end+172800000))for(const o of attachItems(paid.all(...part))){
    const key=o.table_id+':'+(o.seated_at??o.id);
    const v=visits[key]??={id:key,status:'settled',arrived_at:o.seated_at??o.ordered_at??o.created_at,first_order_at:o.ordered_at??o.created_at,settled_at:o.created_at,released_at:o.billed_out_at,guests:o.guests??1,bill:{subtotal_cents:0,discount_cents:0},submissions:[]};
    v.guests=Math.max(v.guests,o.guests??1);v.released_at=o.billed_out_at;v.bill.subtotal_cents+=o.subtotal_cents;v.bill.discount_cents+=o.discount_cents??0;
    v.submissions.push({submitted_at:o.ordered_at??o.created_at,ready_at:o.kitchen_ready_at,lines:o.items});
   }
   const all=Object.values(visits),metrics=(a,b,some=all)=>diningMetrics({visits:some},new Date(a).toISOString(),new Date(b).toISOString());
   // Each day looks only at its own parties: a year of them gone through for every day held up the till.
   const ofDay=new Map();
   for(const v of all){const day=Math.floor((Date.parse(v.arrived_at)-start)/86400000);if(!ofDay.has(day))ofDay.set(day,[]);ofDay.get(day).push(v);}
   const date=n=>new Date(n+8*3600000).toISOString().slice(0,10);
   res.json({...metrics(start,end),daily:Array.from({length:days},(_,i)=>({date:date(start+i*86400000),...metrics(start+i*86400000,start+(i+1)*86400000,ofDay.get(i)??[])})),previous:metrics(start-days*86400000,start),previousFrom:date(start-days*86400000),previousTo:date(start-86400000)});
  })().catch(next);});
  return { diningTables, orderTable, startParty, closeMoves, announceTables, openTableOrders, groupIds, groupName, setGroup, leaveGroup, freeTables, releasePaidTakeout, releaseEmptied };
}

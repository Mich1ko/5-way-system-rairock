import { diningMetrics } from './dining-domain.js';
import { manilaRange } from './kpi-report.js';
import { tableBillRevision } from './table-bill.js';
import { PAYMENT_METHODS } from './payment.js';
import { RAIROCK_FLOOR, RAIROCK_SKETCH_TABLES, rairockTableSize } from './rairock-floor-plan.js';

export function initRairockTables(db) {
 db.exec(`CREATE TABLE IF NOT EXISTS floor_tables (id INTEGER PRIMARY KEY, name TEXT NOT NULL, seats INTEGER NOT NULL DEFAULT 4, x REAL NOT NULL, y REAL NOT NULL, w REAL NOT NULL, h REAL NOT NULL, active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL);`);
 // A waiter's bill request waits on the table until the cashier bills it out or dismisses it.
 const tableColumns=new Set(db.prepare('PRAGMA table_info(floor_tables)').all().map(c=>c.name));
 for(const key of ['bill_requested_at','bill_request_method','bill_requested_by'])if(!tableColumns.has(key))db.exec('ALTER TABLE floor_tables ADD COLUMN '+key+' TEXT');
 const columns=new Set(db.prepare('PRAGMA table_info(orders)').all().map(c=>c.name));
 for(const [key,type] of Object.entries({table_id:'INTEGER',table_name:'TEXT',guests:'INTEGER',customer_tag:'TEXT',seated_at:'TEXT',billed_out_at:'TEXT'}))if(!columns.has(key))db.exec('ALTER TABLE orders ADD COLUMN '+key+' '+type);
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

// Receipts rung up today for a table that hasn't billed out yet. A party left open overnight
// doesn't keep the table busy the next day.
function openTableOrders(tableId = null) {
  const [from] = dayRange();
  return db.prepare(
    `SELECT * FROM orders WHERE status IN ('paid','open') AND table_id IS NOT NULL AND billed_out_at IS NULL AND (status='open' OR created_at >= ?)
       ${tableId ? 'AND table_id = ?' : ''} ORDER BY created_at`
  ).all(...(tableId ? [from, tableId] : [from]));
}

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
  if (withBills) for (const [tableId, party] of open) {
    const orders = withItems.filter((o) => o.table_id === tableId);
    party.bill = { orders, revision: tableBillRevision(orders), taxRate, as_of: asOf };
  }
  return db.prepare('SELECT * FROM floor_tables WHERE active = 1 ORDER BY id').all()
    .map(({ bill_requested_at, bill_request_method, bill_requested_by, ...t }) => {
      const party = open.get(t.id) ?? null;
      return { ...t, party, bill_request: party && bill_requested_at ? { at: bill_requested_at, method: bill_request_method ?? 'cash', by: bill_requested_by } : null };
    });
}

const announceTables = () => storeBroadcast(['pos', 'waiter', 'kitchen', 'admin']).emit('tables.updated');
const clearBillRequest = (id) => db.prepare('UPDATE floor_tables SET bill_requested_at = NULL, bill_request_method = NULL, bill_requested_by = NULL WHERE id = ?').run(id);

// Waiter: the guests asked for the bill and said how they'll pay. The cashier's till shows it as a chip;
// tapping it opens bill out with that payment method picked. Waiters still can't take payment.
app.post('/api/tables/:id/request-bill', requireRole('waiter'), (req, res) => {
  const table = db.prepare('SELECT * FROM floor_tables WHERE id = ? AND active = 1').get(Number(req.params.id));
  if (!table) return res.status(404).json({ error: 'Table not found' });
  if (!openTableOrders(table.id).length) return res.status(409).json({ error: `${table.name} has no orders to bill` });
  const method = req.body?.paymentMethod ?? 'cash';
  if (!Object.hasOwn(PAYMENT_METHODS, method)) return res.status(400).json({ error: 'Choose cash, card or QR' });
  db.prepare('UPDATE floor_tables SET bill_requested_at = ?, bill_request_method = ?, bill_requested_by = ? WHERE id = ?')
    .run(new Date().toISOString(), method, req.staff?.name ?? null, table.id);
  logActivity(req, 'table.bill_requested', `${table.name} asked for the bill · paying by ${PAYMENT_METHODS[method]}`);
  announceTables();
  res.json({ ok: true });
});

// Cashier: hide a bill request without billing the table out (asked by mistake, or handled already).
app.post('/api/tables/:id/bill-request/dismiss', requireRole('pos'), (req, res) => {
  clearBillRequest(Number(req.params.id));
  announceTables();
  res.json({ ok: true });
});

app.get('/api/tables', requireRole(...SELLERS, 'kitchen'), (req, res) => res.json(diningTables(req.role === 'pos' || req.role === 'admin')));

// Cashier: the party paid up and left. The table is free and its receipts get the exit time.
// Bill out is the cashier tablet's job only (and the owner's); waiters cannot free a table.
app.post('/api/tables/:id/bill-out', requireRole('pos'), (req, res) => {
  const table = db.prepare('SELECT * FROM floor_tables WHERE id = ?').get(Number(req.params.id));
  if (!table) return res.status(404).json({ error: 'Table not found' });
  const open = openTableOrders(table.id);
  if (!open.length) return res.status(409).json({ error: `${table.name} is already free` });
  if(open.some(o=>o.status==='open'))return res.status(409).json({error:'This table has unpaid orders. Take payment before releasing it.'});
  const now = new Date().toISOString();
  const stay = Math.round((Date.parse(now) - Date.parse(open[0].seated_at ?? open[0].created_at)) / 60000);
  db.exec('BEGIN');
  try {
    const mark = db.prepare('UPDATE orders SET billed_out_at = ? WHERE id = ?');
    for (const o of open) mark.run(now, o.id);
    clearBillRequest(table.id);
    logActivity(req, 'table.billed_out',
      `${table.name} billed out after ${stay} min · ${open.map((o) => `#${receiptLabel(o)}`).join(', ')} · ${money(open.reduce((n, o) => n + o.total_cents, 0))}`);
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

app.get('/api/admin/tables', (req, res) => res.json(diningTables()));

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
  db.prepare('UPDATE floor_tables SET active = 0 WHERE id = ?').run(table.id);
  logActivity(req, 'table.removed', `Removed ${table.name}`);
  announceTables();
  res.json({ ok: true });
});


  function orderTable(input, rungUpAt) {
    if (input == null) return null;
    const table = db.prepare('SELECT * FROM floor_tables WHERE id = ? AND active = 1').get(Number(input.tableId));
    if (!table) throw new Error('That table no longer exists');
    if (!Number.isInteger(input.guests) || input.guests < 1 || input.guests > 50) throw new Error('Guests must be 1-50');
    if (input.customerTag != null && !['vip','repeat'].includes(input.customerTag)) throw new Error('Invalid customer tag');
    const seatedAt = input.seatedAt ?? rungUpAt;
    if (!Number.isFinite(Date.parse(seatedAt)) || Date.parse(seatedAt) > Date.parse(rungUpAt)+300000 || Date.parse(seatedAt) < Date.parse(rungUpAt)-172800000) throw new Error('Invalid seating time');
    return { ...table, guests: input.guests, customerTag: input.customerTag??null, seatedAt: new Date(seatedAt).toISOString() };
  }

  app.get('/api/admin/table-metrics', requireRole('admin'), (req,res)=>{
   const range=manilaRange(String(req.query.from??''),String(req.query.to??''));
   if(!range)return res.status(400).json({error:'Choose a range of up to 366 days'});
   const {start,end,days}=range,visits={};
   // A party is seated at most two days before its receipts are rung up (see orderTable), so only nearby receipts can belong to these dates.
   const orders=attachItems(db.prepare("SELECT * FROM orders WHERE table_id IS NOT NULL AND status = 'paid' AND created_at >= ? AND created_at < ? ORDER BY created_at,id").all(new Date(range.previousStart-300000).toISOString(),new Date(end+172800000).toISOString()));
   for(const o of orders){
    const key=o.table_id+':'+(o.seated_at??o.id);
    const v=visits[key]??={id:key,status:'settled',arrived_at:o.seated_at??o.ordered_at??o.created_at,first_order_at:o.ordered_at??o.created_at,settled_at:o.created_at,released_at:o.billed_out_at,guests:o.guests??1,bill:{subtotal_cents:0,discount_cents:0},submissions:[]};
    v.guests=Math.max(v.guests,o.guests??1);v.released_at=o.billed_out_at;v.bill.subtotal_cents+=o.subtotal_cents;v.bill.discount_cents+=o.discount_cents??0;
    v.submissions.push({submitted_at:o.ordered_at??o.created_at,ready_at:o.kitchen_ready_at,lines:o.items});
   }
   const metrics=(a,b)=>diningMetrics({visits},new Date(a).toISOString(),new Date(b).toISOString());
   const date=n=>new Date(n+8*3600000).toISOString().slice(0,10);
   res.json({...metrics(start,end),daily:Array.from({length:days},(_,i)=>({date:date(start+i*86400000),...metrics(start+i*86400000,start+(i+1)*86400000)})),previous:metrics(start-days*86400000,start),previousFrom:date(start-days*86400000),previousTo:date(start-86400000)});
  });
  return { orderTable, announceTables, openTableOrders };
}

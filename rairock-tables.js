import { diningMetrics } from './dining-domain.js';

export function initRairockTables(db) {
 db.exec(`CREATE TABLE IF NOT EXISTS floor_tables (id INTEGER PRIMARY KEY, name TEXT NOT NULL, seats INTEGER NOT NULL DEFAULT 4, x REAL NOT NULL, y REAL NOT NULL, w REAL NOT NULL, h REAL NOT NULL, active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL);`);
 const columns=new Set(db.prepare('PRAGMA table_info(orders)').all().map(c=>c.name));
 for(const [key,type] of Object.entries({table_id:'INTEGER',table_name:'TEXT',guests:'INTEGER',customer_tag:'TEXT',seated_at:'TEXT',billed_out_at:'TEXT'}))if(!columns.has(key))db.exec('ALTER TABLE orders ADD COLUMN '+key+' '+type);
 const seeded=db.prepare("SELECT value FROM settings WHERE key = 'rairock_floor_seed_v1'").get();
 if(!seeded){
  db.exec('SAVEPOINT floor_seed');
  try {
   if(!db.prepare('SELECT 1 FROM floor_tables LIMIT 1').get()){
    const insert=db.prepare('INSERT INTO floor_tables (name,seats,x,y,w,h,created_at) VALUES (?,4,?,?,90,50,?)');
    for(let i=0;i<10;i++)insert.run('Table '+(i+1),130+(i%5)*230,180+Math.floor(i/5)*280,new Date().toISOString());
   }
   db.prepare("INSERT INTO settings (key,value) VALUES ('rairock_floor_seed_v1','1')").run();
   db.exec('RELEASE floor_seed');
  }catch(e){db.exec('ROLLBACK TO floor_seed; RELEASE floor_seed');throw e;}
 }
}

export function registerRairockTables({app,db,requireRole,SELLERS,receiptLabel,dayRange,money,logActivity,storeBroadcast,attachItems}) {
const TWO_SEATER=44,SHORT_SIDE=50,LONG_SIDE=90;
function tableSize(seats, upright = false) {
  if (seats <= 2) return { w: TWO_SEATER, h: TWO_SEATER };
  return upright ? { w: SHORT_SIDE, h: LONG_SIDE } : { w: LONG_SIDE, h: SHORT_SIDE };
}
// Resizes a table about its centre, so it stays where it was on the map.
function resized(t, seats = t.seats) {
  const { w, h } = tableSize(seats, t.h > t.w);
  return { w, h, x: Math.max(0, Math.round(t.x + (t.w - w) / 2)), y: Math.max(70, Math.round(t.y + (t.h - h) / 2)) };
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

function diningTables() {
  const open = new Map();
  for (const o of openTableOrders()) {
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
  return db.prepare('SELECT * FROM floor_tables WHERE active = 1 ORDER BY id').all()
    .map((t) => ({ ...t, party: open.get(t.id) ?? null }));
}

const announceTables = () => storeBroadcast(['pos', 'barista', 'kitchen', 'admin']).emit('tables.updated');

app.get('/api/tables', requireRole(...SELLERS, 'kitchen'), (req, res) => res.json(diningTables()));

// Cashier or barista: the party paid up and left. The table is free and its receipts get the exit time.
app.post('/api/tables/:id/bill-out', requireRole(...SELLERS), (req, res) => {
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

// Owner: a new table appears in the bottom-left corner of the map, ready to be dragged into place.
app.post('/api/admin/tables', (req, res) => {
  const name = req.body?.name, seats = Number(req.body?.seats);
  const problem = tableProblem({ name, seats });
  if (problem) return res.status(400).json({ error: problem });
  const id = Number(db.prepare('INSERT INTO floor_tables (name, seats, x, y, w, h, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(name.trim(), seats, 30, 640, tableSize(seats).w, tableSize(seats).h, new Date().toISOString()).lastInsertRowid);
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
  if (!onMap(next.x, 1280) || !onMap(next.y, 720)) return res.status(400).json({ error: 'Table is off the map' });
  // Going from a 2-seater to a bigger table (or back) changes its shape.
  const shape = (next.seats <= 2) === (table.seats <= 2) ? { ...next, w: table.w, h: table.h } : { ...next, ...resized({ ...table, x: next.x, y: next.y }, next.seats) };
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
   const from=String(req.query.from??''),to=String(req.query.to??'');
   if(!/^\d{4}-\d{2}-\d{2}$/.test(from)||!/^\d{4}-\d{2}-\d{2}$/.test(to)||from>to)return res.status(400).json({error:'Choose a valid date range'});
   const start=Date.parse(from+'T00:00:00+08:00'),end=Date.parse(to+'T00:00:00+08:00')+86400000,days=(end-start)/86400000;
   if(!Number.isInteger(days)||days<1||days>366||new Date(start+8*3600000).toISOString().slice(0,10)!==from||new Date(end-86400000+8*3600000).toISOString().slice(0,10)!==to)return res.status(400).json({error:'Choose a range of up to 366 days'});
   const visits={};
   const orders=attachItems(db.prepare("SELECT * FROM orders WHERE table_id IS NOT NULL AND status = 'paid' ORDER BY created_at,id").all());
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

import { PREP_STATIONS, preparationStation, completionField, stationItems, versionField, ticketRevisionField } from './preparation.js';

export function syncPreparation(db, id) {
  const order=db.prepare('SELECT * FROM orders WHERE id=?').get(id);
  if (!['paid','open'].includes(order.status)) return;
  const items=db.prepare('SELECT * FROM order_items WHERE order_id=?').all(id);
  const required=PREP_STATIONS.filter(s=>items.some(i=>i.prep_station===s&&i.qty>0));
  const done=required.length&&required.every(s=>order[completionField(s)]);
  const touched=items.some(i=>i.kitchen_started_at)||required.some(s=>order[completionField(s)]);
  db.prepare('UPDATE orders SET kitchen_status=?,kitchen_started_at=?,kitchen_ready_at=? WHERE id=?')
    .run(!required.length?'none':done?'ready':touched?'preparing':'new',touched?order.kitchen_started_at??items.find(i=>i.kitchen_started_at)?.kitchen_started_at??new Date().toISOString():null,
      done?required.map(s=>order[completionField(s)]).sort().at(-1):null,id);
}

export function initPreparation(db) {
  for(const [table,fields] of Object.entries({menu_items:['prep_station'],order_items:['prep_station'],orders:['kitchen_completed_at','kitchen_removed_json','kitchen_removed_at']})) {
    const present=new Set(db.prepare(`PRAGMA table_info(${table})`).all().map(c=>c.name));
    for(const field of fields)if(!present.has(field))db.exec(`ALTER TABLE ${table} ADD COLUMN ${field} TEXT`);
  }
  const orderColumns=new Set(db.prepare('PRAGMA table_info(orders)').all().map(c=>c.name));
  for(const station of PREP_STATIONS)if(!orderColumns.has(versionField(station)))db.exec(`ALTER TABLE orders ADD COLUMN ${versionField(station)} INTEGER NOT NULL DEFAULT 1`);
  for(const station of PREP_STATIONS)if(!orderColumns.has(ticketRevisionField(station))){
    db.exec(`ALTER TABLE orders ADD COLUMN ${ticketRevisionField(station)} INTEGER NOT NULL DEFAULT 0`);
    // Kitchen's existing print ledger uses the old edit count; preserve its keys.
    if(station==='kitchen'&&orderColumns.has('edit_count'))db.exec('UPDATE orders SET kitchen_ticket_revision=edit_count');
  }
  if(db.prepare("SELECT 1 FROM settings WHERE key='preparation_stations_v1'").get())return;
  db.exec('SAVEPOINT preparation_migration');
  try{
    const rows=db.prepare('SELECT i.*,m.category,m.prep_station AS menu_station,o.status AS sale_status,o.kitchen_status AS previous_status FROM order_items i JOIN orders o ON o.id=i.order_id LEFT JOIN menu_items m ON m.id=i.menu_item_id').all();
    const route=db.prepare('UPDATE order_items SET prep_station=?,sends_to_kitchen=? WHERE id=?');
    for(const i of rows){
      // Previously fulfilled, non-preparation lines stay historical; the rest
      // follow today's routing (food to the kitchen), without replaying sales.
      const historical=i.sends_to_kitchen===0&&i.sale_status==='paid'&&['none','ready'].includes(i.previous_status);
      const station=historical?'none':preparationStation({...i,prep_station:i.menu_station});
      route.run(station,station==='none'?0:1,i.id);
    }
    for(const o of db.prepare('SELECT * FROM orders').all()) {
      if(o.kitchen_status==='ready'||o.kitchen_status==='none'&&o.status!=='open') {
        const at=o.kitchen_ready_at??o.created_at;
        for(const station of PREP_STATIONS)if(db.prepare('SELECT 1 FROM order_items WHERE order_id=? AND prep_station=?').get(o.id,station)) {
          db.prepare(`UPDATE orders SET ${completionField(station)}=? WHERE id=?`).run(at,o.id);
          db.prepare('UPDATE order_items SET kitchen_started_at=COALESCE(kitchen_started_at,?),kitchen_ready_at=COALESCE(kitchen_ready_at,?),ready_qty=qty WHERE order_id=? AND prep_station=?').run(at,at,o.id,station);
        }
      }
      syncPreparation(db,o.id);
    }
    db.prepare("INSERT INTO settings(key,value) VALUES('preparation_stations_v1','1')").run();
    db.exec('RELEASE preparation_migration');
  }catch(e){db.exec('ROLLBACK TO preparation_migration; RELEASE preparation_migration');throw e;}
}

export function registerPreparation({app,db,requireRole,loadOrder,attachItems,storeBroadcast,logActivity,announceTables}) {
  function destination(req,res) {
    const station=req.body?.station??req.query.station??'kitchen';
    if(!PREP_STATIONS.includes(station)){res.status(400).json({error:'Only the kitchen has a preparation screen'});return null;}
    if(req.role!=='admin'&&req.role!==station){res.status(403).json({error:'Use your own preparation station'});return null;}
    return station;
  }
  const announce=order=>{
    storeBroadcast(['kitchen','waiter','pos','admin']).emit('ticket.updated',order);
    storeBroadcast(['pos','waiter','admin']).emit('pickup.updated');announceTables();
  };
  app.get('/api/kitchen/tickets', (req,res)=>{
    const all=req.role==='admin'&&req.query.station==='all';
    const station=all?null:destination(req,res);if(!all&&!station)return;
    const orders=attachItems(db.prepare("SELECT * FROM orders WHERE status IN ('paid','open') AND kitchen_status IN ('new','preparing') ORDER BY id").all());
    res.json(all?orders:orders.filter(o=>!o[completionField(station)]&&stationItems(o,station).length).map(o=>({...o,items:stationItems(o,station)})));
  });
  // Orders voided, or left without any food by an edit, in the last 12 hours before the station closed them, for a
  // screen that was out of touch at that moment.
  app.get('/api/kitchen/cancelled', (req,res)=>{
    const station=destination(req,res);if(!station)return;
    const since=new Date(Date.now()-12*3_600_000).toISOString();
    const orders=attachItems(db.prepare("SELECT * FROM orders WHERE status IN ('voided','cancelled') AND voided_at>=? ORDER BY id").all(since));
    const emptied=attachItems(db.prepare("SELECT * FROM orders WHERE status IN ('paid','open') AND kitchen_removed_json IS NOT NULL AND kitchen_removed_at>=? ORDER BY id").all(since));
    res.json([...orders.filter(o=>!o[completionField(station)]&&stationItems(o,station).length),...emptied]);
  });
  function validate(req,res,station) {
    const order=loadOrder(Number(req.params.id));
    if(!order||!['paid','open'].includes(order.status)||order[completionField(station)]||!stationItems(order,station).length){res.status(409).json({error:'This station ticket is no longer open'});return null;}
    // Another station's cooking does not change this station's work. Its own
    // actions and item edits do: reject an outdated view of that work only.
    const stale=req.body?.expectedStationVersion!=null?req.body.expectedStationVersion!==order[versionField(station)]:req.body?.expectedVersion!=null&&req.body.expectedVersion!==order.version;
    if(stale){res.status(409).json({error:'This ticket changed. Check the latest items and try again.'});return null;}
    return order;
  }
  app.patch('/api/orders/:id/kitchen',requireRole('kitchen'),(req,res)=>{
    const station=destination(req,res);if(!station)return;
    const order=validate(req,res,station);if(!order)return;
    const status=req.body?.status;
    if(!['preparing','ready'].includes(status))return res.status(409).json({error:'Choose Start all or Done'});
    const at=new Date().toISOString();db.exec('SAVEPOINT station_ticket');
    try{
      db.prepare('UPDATE order_items SET kitchen_started_at=COALESCE(kitchen_started_at,?) WHERE order_id=? AND prep_station=?').run(at,order.id,station);
      if(status==='ready'){
        db.prepare('UPDATE order_items SET kitchen_ready_at=COALESCE(kitchen_ready_at,?),ready_qty=qty WHERE order_id=? AND prep_station=?').run(at,order.id,station);
        db.prepare(`UPDATE orders SET ${completionField(station)}=? WHERE id=?`).run(at,order.id);
      }
      syncPreparation(db,order.id);db.prepare(`UPDATE orders SET version=version+1,${versionField(station)}=${versionField(station)}+1 WHERE id=?`).run(order.id);
      logActivity(req,status==='ready'?'kitchen.done':'kitchen.started',`${status==='ready'?'Manually completed':'Started all items on'} ${station} ticket #${order.receipt_label}`,order.id);
      db.exec('RELEASE station_ticket');
    }catch(e){db.exec('ROLLBACK TO station_ticket; RELEASE station_ticket');throw e;}
    const updated=loadOrder(order.id);announce(updated);res.json(updated);
  });
  app.patch('/api/orders/:id/items/:itemId/kitchen',requireRole('kitchen'),(req,res)=>{
    const station=destination(req,res);if(!station)return;
    const order=validate(req,res,station);if(!order)return;
    const item=order.items.find(i=>i.id===Number(req.params.itemId));
    if(!item)return res.status(404).json({error:'Item not found on this ticket'});
    if(item.prep_station!==station)return res.status(403).json({error:'This item belongs to another preparation station'});
    const state=typeof req.body?.ready==='boolean'?(req.body.ready?'ready':'waiting'):req.body?.state;
    if(!['waiting','cooking','ready'].includes(state))return res.status(400).json({error:'Choose waiting, cooking or ready'});
    const at=new Date().toISOString();db.exec('SAVEPOINT station_item');
    try{
      db.prepare('UPDATE order_items SET kitchen_started_at=?,kitchen_ready_at=?,ready_qty=? WHERE id=?').run(state==='waiting'?null:item.kitchen_started_at??at,state==='ready'?at:null,state==='ready'?item.qty:0,item.id);
      syncPreparation(db,order.id);db.prepare(`UPDATE orders SET version=version+1,${versionField(station)}=${versionField(station)}+1 WHERE id=?`).run(order.id);
      db.exec('RELEASE station_item');
    }catch(e){db.exec('ROLLBACK TO station_item; RELEASE station_item');throw e;}
    const updated=loadOrder(order.id);announce(updated);res.json(updated);
  });
}

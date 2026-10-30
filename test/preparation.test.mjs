import assert from 'node:assert/strict';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { preparationStation } from '../preparation.js';
import { initPreparation } from '../preparation-server.js';
import { kitchenSlipBytes, receiptBytes } from '../receipt-printing.js';
import { launch } from './support/server.mjs';

test('drink categories route to barista, food stays in kitchen, and explicit menu choices take precedence',()=>{
  for(const category of ['Beverages','Drinks','Juice','Hot Coffee','Iced Tea','Milkshakes','Softdrinks','Beers','Liquor / Wine'])assert.equal(preparationStation({category,name:'Example',sends_to_kitchen:0}),'barista',category);
  for(const name of ['Mango Juice','Fruit Shake','Cafe Latte','Bottled water'])assert.equal(preparationStation({name,sends_to_kitchen:0}),'barista',name);
  for(const [name,category] of [['Beer battered fish','Seafood'],['Coffee cake','Dessert'],['Chicken with wine sauce','Chicken']])assert.equal(preparationStation({name,category,sends_to_kitchen:1}),'kitchen');
  assert.equal(preparationStation({name:'Gift card',sends_to_kitchen:0}),'none');
  assert.equal(preparationStation({category:'Beverages',prep_station:'none'}),'none');
});

test('mixed unpaid orders split preparation, require each station Done, print separately and reopen only changed work',async()=>{
  const app=await launch();try{
    const owner=await app.login('admin'),pos=await app.login('pos'),cook=await app.login('kitchen'),bar=await app.login('barista');
    const add=async(name,category,sendsToKitchen)=>(await app.request('/api/menu/requests',owner,{name,category,priceCents:10000,sendsToKitchen})).data;
    const food=await add('Food audit meal','Seafood',true),drink=await add('Fresh mango juice','Beverages',false);
    let order=(await app.request('/api/orders',pos,{clientId:'mixed-stations',deferredPayment:true,items:[{menuItemId:food.id,qty:1,note:'No onions'},{menuItemId:drink.id,qty:2,note:'Less ice',prep_station:'kitchen'}]})).data;
    const list=async(cookie,station)=>(await app.request('/api/kitchen/tickets'+(station?'?station='+station:''),cookie)).data;
    assert.equal((await list(cook))[0].items.length,1);assert.equal((await list(cook))[0].items[0].name,food.name);
    assert.equal((await list(bar))[0].items.length,1);assert.equal((await list(bar))[0].items[0].prep_station,'barista');
    assert.equal((await app.request('/api/kitchen/tickets?station=kitchen',bar)).status,403);
    assert.equal((await app.request('/api/kitchen/tickets?station=barista',cook)).status,403);
    const write=async(cookie,body,item)=>{const r=await app.request(`/api/orders/${order.id}/${item?'items/'+item+'/':''}kitchen`,cookie,{...body,expectedVersion:order.version},'PATCH');assert.equal(r.status,200,JSON.stringify(r.data));order=r.data;};
    assert.equal((await app.request(`/api/orders/${order.id}/items/${order.items[0].id}/kitchen`,bar,{state:'ready'},'PATCH')).status,403);
    assert.equal((await app.request(`/api/orders/${order.id}/items/${order.items[1].id}/kitchen`,cook,{state:'ready'},'PATCH')).status,403);
    for(const [station,included,excluded] of [['kitchen',food.name,drink.name],['barista',drink.name,food.name]]){
      const text=kitchenSlipBytes(order,station).toString('ascii');assert.ok(text.includes(included));assert.ok(!text.includes(excluded));assert.ok(!text.includes('100.00'));
    }
    assert.ok(receiptBytes(order).toString('ascii').includes(drink.name));assert.ok(receiptBytes(order).toString('ascii').includes(food.name));
    await write(bar,{state:'cooking'},order.items[1].id);await write(bar,{state:'ready'},order.items[1].id);
    assert.equal((await list(bar)).length,1,'all ready drinks stay visible until manual Done');
    await write(bar,{status:'ready'});
    assert.equal((await list(bar)).length,0);assert.equal((await list(cook)).length,1);assert.equal(order.kitchen_status,'preparing');assert.ok(order.barista_completed_at);assert.equal(order.kitchen_completed_at,null);
    assert.equal(order.items[0].kitchen_ready_at,null);
    let pickups=(await app.request('/api/pos/ready',pos)).data;assert.equal(pickups.length,1);assert.equal(pickups[0].preparation_station,'barista');
    await write(cook,{status:'preparing'});await write(cook,{status:'ready'});assert.equal(order.kitchen_status,'ready');
    assert.equal((await list(cook)).length,0);assert.equal((await app.request('/api/pos/ready',pos)).data.length,2);
    const foodDone=order.kitchen_completed_at,foodRevision=order.kitchen_ticket_revision,drinkRevision=order.barista_ticket_revision,foodPickup=(await app.request('/api/pos/ready',pos)).data.find(p=>p.preparation_station==='kitchen').key;
    const edited=await app.request(`/api/orders/${order.id}`,owner,{expectedVersion:order.version,items:order.items.map(i=>({id:i.id,menuItemId:i.menu_item_id,qty:i.qty,note:i.prep_station==='barista'?'No ice':i.note}))},'PATCH');
    assert.equal(edited.status,200,JSON.stringify(edited.data));order=edited.data.order;
    assert.equal(order.kitchen_completed_at,foodDone);assert.equal(order.barista_completed_at,null);
    assert.equal(order.kitchen_ticket_revision,foodRevision);assert.equal(order.barista_ticket_revision,drinkRevision+1);
    assert.equal((await list(cook)).length,0);assert.equal((await list(bar)).length,1);
    assert.equal((await app.request('/api/pos/ready',pos)).data.find(p=>p.preparation_station==='kitchen').key,foodPickup,'unchanged station does not announce collection twice');
    assert.equal((await app.request('/api/admin/day',owner)).data.summary.order_count,0);
    const config=(await app.request('/api/admin/menu',owner)).data.find(i=>i.id===drink.id);
    assert.equal((await app.request(`/api/admin/menu/${drink.id}`,owner,{...{name:config.name,category:config.category,priceCents:config.price_cents,pricingMode:'fixed',sendsToKitchen:false,prepStation:'none',expectedVersion:config.version}},'PATCH')).status,200);
    assert.equal((await list(bar))[0].items[0].prep_station,'barista','sold lines retain their preparation destination');
  }finally{await app.close();}
});

test('stations work concurrently without false conflicts while edits invalidate only affected preparation',async()=>{
  const app=await launch();try{
    const owner=await app.login('admin'),cook=await app.login('kitchen'),bar=await app.login('barista');
    const menu=(await app.request('/api/menu',owner)).data.items;
    const food=menu.find(m=>m.prep_station==='kitchen'&&m.pricing_mode==='fixed'),drink=menu.find(m=>m.prep_station==='barista');
    const o=(await app.request('/api/orders',owner,{clientId:'parallel-stations',deferredPayment:true,items:[{menuItemId:food.id,qty:1},{menuItemId:drink.id,qty:1}]})).data;
    const start=await Promise.all([[cook,'kitchen'],[bar,'barista']].map(([cookie,station])=>app.request(`/api/orders/${o.id}/kitchen`,cookie,{status:'preparing',expectedVersion:o.version,expectedStationVersion:o[station+'_prep_version']},'PATCH')));
    assert.deepEqual(start.map(r=>r.status),[200,200]);
    const current=(await app.request('/api/orders/'+o.id,owner)).data;
    const edited=await app.request('/api/orders/'+o.id,owner,{items:current.items.map(i=>({id:i.id,menuItemId:i.menu_item_id,qty:i.qty,note:i.prep_station==='kitchen'?'No garlic':i.note}))},'PATCH');assert.equal(edited.status,200);
    const done=await Promise.all([[cook,'kitchen'],[bar,'barista']].map(([cookie,station])=>app.request(`/api/orders/${o.id}/kitchen`,cookie,{status:'ready',expectedVersion:current.version,expectedStationVersion:current[station+'_prep_version']},'PATCH')));
    assert.deepEqual(done.map(r=>r.status),[409,200]);
    const latest=(await app.request('/api/orders/'+o.id,owner)).data;assert.equal(latest.kitchen_completed_at,null);assert.ok(latest.barista_completed_at);assert.equal(latest.items[0].kitchen_ready_at,null);
  }finally{await app.close();}
});

test('routing migration preserves completed history and queues previously unpaid drinks once',()=>{
  const db=new DatabaseSync(':memory:');try{
    db.exec(`CREATE TABLE settings(key TEXT PRIMARY KEY,value TEXT);
      CREATE TABLE menu_items(id INTEGER PRIMARY KEY,name TEXT,category TEXT);
      CREATE TABLE orders(id INTEGER PRIMARY KEY,status TEXT,kitchen_status TEXT,created_at TEXT,kitchen_started_at TEXT,kitchen_ready_at TEXT);
      CREATE TABLE order_items(id INTEGER PRIMARY KEY,order_id INTEGER,menu_item_id INTEGER,name TEXT,qty INTEGER,sends_to_kitchen INTEGER,kitchen_started_at TEXT,kitchen_ready_at TEXT,ready_qty INTEGER);
      INSERT INTO menu_items VALUES(1,'Fish','Seafood'),(2,'Orange juice','Beverages');
      INSERT INTO orders VALUES(1,'paid','ready','2026-01-01',NULL,'2026-01-01'),(2,'paid','none','2026-01-01',NULL,NULL),(3,'open','none','2026-01-01',NULL,NULL);
      INSERT INTO order_items VALUES(1,1,1,'Fish',1,1,NULL,NULL,0),(2,2,2,'Orange juice',1,0,NULL,NULL,0),(3,3,2,'Orange juice',1,0,NULL,NULL,0);`);
    initPreparation(db);
    assert.ok(db.prepare('SELECT * FROM orders WHERE id=1').get().kitchen_completed_at);
    assert.equal(db.prepare('SELECT * FROM orders WHERE id=2').get().kitchen_status,'none');
    assert.equal(db.prepare('SELECT * FROM order_items WHERE id=2').get().prep_station,'none');
    assert.equal(db.prepare('SELECT * FROM orders WHERE id=3').get().kitchen_status,'new');
    assert.equal(db.prepare('SELECT * FROM orders WHERE id=3').get().barista_completed_at,null);
    const snapshot=JSON.stringify(db.prepare('SELECT * FROM orders').all());initPreparation(db);assert.equal(JSON.stringify(db.prepare('SELECT * FROM orders').all()),snapshot);
  }finally{db.close();}
});

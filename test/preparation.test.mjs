import assert from 'node:assert/strict';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { preparationStation, PREP_STATIONS } from '../preparation.js';
import { initPreparation } from '../preparation-server.js';
import { kitchenSlipBytes, receiptBytes } from '../receipt-printing.js';
import { launch } from './support/server.mjs';

test('only food goes to the kitchen: drinks need no preparation and explicit menu choices take precedence',()=>{
  assert.deepEqual(PREP_STATIONS,['kitchen']);
  for(const category of ['Beverages','Drinks','Juice','Hot Coffee','Iced Tea','Milkshakes','Softdrinks','Beers','Liquor / Wine'])assert.equal(preparationStation({category,name:'Example',sends_to_kitchen:1}),'none',category);
  for(const name of ['Mango Juice','Fruit Shake','Cafe Latte','Bottled water','San Mig Light Beer'])assert.equal(preparationStation({name,sends_to_kitchen:1}),'none',name);
  for(const [name,category] of [['Beer battered fish','Seafood'],['Coffee cake','Dessert'],['Chicken with wine sauce','Chicken']])assert.equal(preparationStation({name,category,sends_to_kitchen:1}),'kitchen');
  assert.equal(preparationStation({name:'Gift card',sends_to_kitchen:0}),'none');
  assert.equal(preparationStation({category:'Beverages',prep_station:'none'}),'none');
  assert.equal(preparationStation({category:'Beers',prep_station:'kitchen'}),'kitchen','the owner can still send a drink to the kitchen on purpose');
  assert.equal(preparationStation({category:'Seafood',name:'Old drink line',prep_station:'barista',sends_to_kitchen:1}),'none','lines from the retired barista station are not kitchen work');
});

test('waiter orders reach the kitchen as food only, and only the cashier can take payment',async()=>{
  const app=await launch();try{
    const owner=await app.login('admin'),pos=await app.login('pos'),cook=await app.login('kitchen'),waiter=await app.login('waiter');
    const add=async(name,category,sendsToKitchen)=>(await app.request('/api/menu/requests',owner,{name,category,priceCents:10000,sendsToKitchen})).data;
    const food=await add('Food audit meal','Seafood',true),beer=await add('Audit beer','Beers',true);
    const items=[{menuItemId:food.id,qty:1,note:'No onions'},{menuItemId:beer.id,qty:2,note:'Extra cold'}];
    assert.equal((await app.request('/api/orders',waiter,{clientId:'waiter-paid',items,cashTenderedCents:30000})).status,403,'the waiter cannot ring up a paid sale');
    const sent=await app.request('/api/orders',waiter,{clientId:'waiter-sends',deferredPayment:true,items});
    assert.equal(sent.status,201,JSON.stringify(sent.data));let order=sent.data;
    assert.equal(order.status,'open');assert.equal(order.station,'cashier','waiter orders land on the cashier till');
    assert.equal(order.items.find(i=>i.menu_item_id===beer.id).prep_station,'none');
    const list=async cookie=>(await app.request('/api/kitchen/tickets',cookie)).data;
    const tickets=await list(cook);assert.equal(tickets.length,1);assert.deepEqual(tickets[0].items.map(i=>i.name),[food.name],'no drinks on the kitchen screen');
    assert.equal((await app.request('/api/kitchen/tickets',waiter)).status,403);
    assert.equal((await app.request('/api/kitchen/tickets?station=barista',cook)).status,400,'there is no barista station any more');
    const beerLine=order.items.find(i=>i.menu_item_id===beer.id),foodLine=order.items.find(i=>i.menu_item_id===food.id);
    assert.equal((await app.request(`/api/orders/${order.id}/items/${beerLine.id}/kitchen`,cook,{state:'ready'},'PATCH')).status,403,'the kitchen cannot touch drink lines');
    assert.equal((await app.request(`/api/orders/${order.id}/items/${foodLine.id}/kitchen`,waiter,{state:'ready'},'PATCH')).status,403,'the waiter cannot work kitchen tickets');
    const slip=kitchenSlipBytes(order,'kitchen').toString('ascii');assert.ok(slip.includes(food.name));assert.ok(!slip.includes(beer.name));assert.ok(!slip.includes('100.00'));
    assert.ok(receiptBytes(order).toString('ascii').includes(beer.name),'the customer receipt keeps the whole order');
    assert.ok((await app.request('/api/pos/unpaid',pos)).data.some(o=>o.id===order.id),'the cashier sees the waiter order to bill out');

    // The waiter tablet has no payment, bill out, receipt changes or sales.
    const current=(await app.request(`/api/orders/${order.id}`,waiter)).data;
    assert.equal((await app.request('/api/pos/pay-completed',waiter,{clientId:'waiter-pay',orderClientId:'waiter-sends',paymentMethod:'cash',cashTenderedCents:30000,expectedTotalCents:current.total_cents})).status,403);
    assert.equal((await app.request(`/api/orders/${order.id}`,waiter,{expectedVersion:current.version,items:[{menuItemId:food.id,qty:1}]},'PATCH')).status,403);
    assert.equal((await app.request(`/api/orders/${order.id}/void`,waiter,{reason:'test',expectedVersion:current.version})).status,403);
    assert.equal((await app.request('/api/pos/today',waiter)).status,403);
    assert.equal((await app.request('/api/pos/today',pos)).status,200);

    const write=async(body,item)=>{const r=await app.request(`/api/orders/${order.id}/${item?'items/'+item+'/':''}kitchen`,cook,{...body,expectedVersion:order.version},'PATCH');assert.equal(r.status,200,JSON.stringify(r.data));order=r.data;};
    await write({state:'cooking'},foodLine.id);await write({state:'ready'},foodLine.id);
    assert.equal((await list(cook)).length,1,'all ready food stays visible until manual Done');
    await write({status:'ready'});
    assert.equal((await list(cook)).length,0);assert.equal(order.kitchen_status,'ready');assert.ok(order.kitchen_completed_at);
    for(const cookie of [pos,waiter]){const pickups=(await app.request('/api/pos/ready',cookie)).data;assert.equal(pickups.length,1);assert.equal(pickups[0].preparation_station,'kitchen');assert.deepEqual(pickups[0].items.map(i=>i.name),[food.name]);}

    // A drink change does not reopen the kitchen; a food change does.
    const foodDone=order.kitchen_completed_at,foodRevision=order.kitchen_ticket_revision;
    const edit=async note=>{const r=await app.request(`/api/orders/${order.id}`,owner,{expectedVersion:order.version,items:order.items.map(i=>({id:i.id,menuItemId:i.menu_item_id,qty:i.qty,note:note(i)}))},'PATCH');assert.equal(r.status,200,JSON.stringify(r.data));order=r.data.order;};
    await edit(i=>i.menu_item_id===beer.id?'No ice':i.note);
    assert.equal(order.kitchen_completed_at,foodDone);assert.equal(order.kitchen_ticket_revision,foodRevision);assert.equal((await list(cook)).length,0);
    await edit(i=>i.menu_item_id===food.id?'No garlic':i.note);
    assert.equal(order.kitchen_completed_at,null);assert.equal(order.kitchen_ticket_revision,foodRevision+1);assert.equal((await list(cook)).length,1);

    const settle=await app.request('/api/pos/pay-completed',pos,{clientId:'cashier-pay',orderClientId:'waiter-sends',paymentMethod:'cash',cashTenderedCents:30000,expectedTotalCents:order.total_cents});
    assert.equal(settle.status,200,JSON.stringify(settle.data));assert.equal(settle.data.status,'paid');
  }finally{await app.close();}
});

test('routing migration preserves completed history and never queues drinks for the kitchen',()=>{
  const db=new DatabaseSync(':memory:');try{
    db.exec(`CREATE TABLE settings(key TEXT PRIMARY KEY,value TEXT);
      CREATE TABLE menu_items(id INTEGER PRIMARY KEY,name TEXT,category TEXT);
      CREATE TABLE orders(id INTEGER PRIMARY KEY,status TEXT,kitchen_status TEXT,created_at TEXT,kitchen_started_at TEXT,kitchen_ready_at TEXT);
      CREATE TABLE order_items(id INTEGER PRIMARY KEY,order_id INTEGER,menu_item_id INTEGER,name TEXT,qty INTEGER,sends_to_kitchen INTEGER,kitchen_started_at TEXT,kitchen_ready_at TEXT,ready_qty INTEGER);
      INSERT INTO menu_items VALUES(1,'Fish','Seafood'),(2,'Orange juice','Beverages');
      INSERT INTO orders VALUES(1,'paid','ready','2026-01-01',NULL,'2026-01-01'),(2,'paid','none','2026-01-01',NULL,NULL),(3,'open','none','2026-01-01',NULL,NULL),(4,'open','new','2026-01-01',NULL,NULL);
      INSERT INTO order_items VALUES(1,1,1,'Fish',1,1,NULL,NULL,0),(2,2,2,'Orange juice',1,0,NULL,NULL,0),(3,3,2,'Orange juice',1,0,NULL,NULL,0),(4,4,1,'Fish',1,1,NULL,NULL,0),(5,4,2,'Orange juice',1,1,NULL,NULL,0);`);
    initPreparation(db);
    assert.ok(db.prepare('SELECT * FROM orders WHERE id=1').get().kitchen_completed_at);
    assert.equal(db.prepare('SELECT * FROM orders WHERE id=2').get().kitchen_status,'none');
    assert.equal(db.prepare('SELECT * FROM order_items WHERE id=2').get().prep_station,'none');
    assert.equal(db.prepare('SELECT * FROM orders WHERE id=3').get().kitchen_status,'none','an unpaid drinks-only order has nothing to cook');
    assert.equal(db.prepare('SELECT * FROM orders WHERE id=4').get().kitchen_status,'new');
    assert.deepEqual(db.prepare('SELECT prep_station FROM order_items WHERE order_id=4 ORDER BY id').all().map(r=>r.prep_station),['kitchen','none']);
    const snapshot=JSON.stringify(db.prepare('SELECT * FROM orders').all());initPreparation(db);assert.equal(JSON.stringify(db.prepare('SELECT * FROM orders').all()),snapshot);
  }finally{db.close();}
});

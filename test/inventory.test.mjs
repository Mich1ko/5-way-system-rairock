import test from 'node:test';
import assert from 'node:assert/strict';
import { launch } from './support/server.mjs';
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { initInventory } from '../inventory-service.js';

async function fixture(run) {
  const app=await launch({ typedPrices: true });
  try {
    const owner=await app.login('admin'),pos=await app.login('pos'),staff=await app.login('inventory');
    const request=async(url,body,method,cookie=owner)=>app.request(url,cookie,body,method);
    const stock=async(name,quantity=10,unit='kg')=>(await request('/api/inventory/items',{name,unit,quantity,threshold:1,category:'Seafoods Product'})).data;
    const balance=async id=>(await request('/api/inventory')).data.find(i=>i.id===id);
    const menu=(await request('/api/menu')).data.items;
    await run({app,owner,pos,staff,request,stock,balance,menu});
  } finally {await app.close();}
}

test('IN / OUT / RS entries are retry-safe, version checked, converted and reconcilable',()=>fixture(async({app,owner,request,stock,balance})=>{
  const fish=await stock('Fish',2);
  const body={operationId:crypto.randomUUID(),expectedVersion:fish.version,kind:'received',amount:500,unit:'g',note:'Delivery 42'};
  assert.equal((await request(`/api/inventory/${fish.id}/stock`,body)).status,200);
  assert.equal((await request(`/api/inventory/${fish.id}/stock`,body)).status,200);
  assert.equal((await balance(fish.id)).quantity,2.5);
  assert.equal((await request(`/api/inventory/${fish.id}/stock`,{...body,amount:600})).status,409);
  assert.equal((await request(`/api/inventory/${fish.id}/stock`,{...body,operationId:crypto.randomUUID()})).status,409);
  await request(`/api/inventory/${fish.id}/stock`,{kind:'waste',amount:0.25,note:'Spoiled'});
  await request(`/api/inventory/${fish.id}/stock`,{kind:'count',amount:2,note:'Physical closing count'});
  const date=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Manila',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
  const sheet=(await request(`/api/inventory/sheet?start=${date}&days=1`)).data.items.find(i=>i.id===fish.id).days[0];
  assert.deepEqual(sheet,{date,rs:2,in:0.5,out:0.25,adjustment:1.75});
  assert.equal((await request('/api/admin/inventory/reconciliation')).data[0].difference,0);
  const raw=await fetch(`${app.base}/rairock/api/inventory/${fish.id}/stock`,{method:'POST',headers:{cookie:owner,'Content-Type':'application/json'},body:JSON.stringify({kind:'received',amount:1})});
  assert.equal(raw.status,400,'missing retry identifier is rejected');
}));

test('weighted portions capture independent recipes; a void returns unprepared stock and wastes prepared stock without asking',()=>fixture(async({app,request,stock,balance,menu})=>{
  const fish=await stock('Whole fish'),oil=await stock('Oil',1000,'mL'),dish=menu.find(m=>m.pricing_mode==='weight');
  await request(`/api/admin/recipes/${dish.id}`,{ingredients:[{inventoryItemId:fish.id,qty:1,basis:'kg'},{inventoryItemId:oil.id,qty:20,basis:'portion'}]},'PUT');
  const items=[{menuItemId:dish.id,qty:1,unitPriceCents:10000,weightValue:250,weightUnit:'g'},{menuItemId:dish.id,qty:1,unitPriceCents:20000,weightValue:0.6,weightUnit:'kg'}];
  const body={clientId:'weighted-stock',deferredPayment:true,items};
  const sale=await request('/api/orders',body);assert.equal(sale.status,201,JSON.stringify(sale.data));
  assert.equal((await balance(fish.id)).quantity,9.15);assert.equal((await balance(oil.id)).quantity,960);
  await request('/api/orders',body);assert.equal((await balance(fish.id)).quantity,9.15);
  await request(`/api/admin/recipes/${dish.id}`,{ingredients:[{inventoryItemId:fish.id,qty:2,basis:'kg'}]},'PUT');
  // Not started by the kitchen: everything goes back, with no dialog.
  const cancel={operationId:crypto.randomUUID(),expectedVersion:sale.data.version,reason:'Customer left'};
  assert.equal((await request(`/api/orders/${sale.data.id}/void`,cancel)).status,200);
  assert.equal((await request(`/api/orders/${sale.data.id}/void`,cancel)).status,200);
  assert.equal((await balance(fish.id)).quantity,10);assert.equal((await balance(oil.id)).quantity,1000);
  // Already cooking: the void wastes the stock instead of returning it.
  await request(`/api/admin/recipes/${dish.id}`,{ingredients:[{inventoryItemId:fish.id,qty:1,basis:'kg'}]},'PUT');
  const cooked=await request('/api/orders',{clientId:'weighted-cooked',deferredPayment:true,items});assert.equal(cooked.status,201);
  assert.equal((await balance(fish.id)).quantity,9.15);
  const started=await request(`/api/orders/${cooked.data.id}/kitchen`,{status:'preparing'},'PATCH',await app.login('kitchen'));assert.equal(started.status,200,JSON.stringify(started.data));
  const current=(await request(`/api/orders/${cooked.data.id}`)).data;
  assert.equal((await request(`/api/orders/${cooked.data.id}/void`,{operationId:crypto.randomUUID(),expectedVersion:current.version,reason:'Customer left'})).status,200);
  assert.equal((await balance(fish.id)).quantity,9.15,'prepared fish is not returned');
  const history=(await request('/api/inventory/history')).data.rows;
  assert.equal(history.filter(r=>r.item_id===fish.id).reduce((n,r)=>n+r.waste_quantity,0),0.85);
  assert.ok((await request('/api/admin/inventory/reconciliation')).data.every(r=>r.difference===0));
}));

test('a sale is never refused for stock: selling below zero flags the item until it is counted',()=>fixture(async({request,stock,balance,menu,pos,staff})=>{
  const item=await stock('Last bottle',1,'pcs'),dish=menu.find(m=>m.pricing_mode==='fixed');
  await request(`/api/admin/recipes/${dish.id}`,{mode:'packaged',ingredients:[{inventoryItemId:item.id,qty:1}]},'PUT');
  const make=clientId=>({clientId,deferredPayment:true,items:[{menuItemId:dish.id,qty:1}]});
  const responses=await Promise.all([request('/api/orders',make('race-one'),undefined,pos),request('/api/orders',make('race-two'),undefined,pos)]);
  assert.deepEqual(responses.map(r=>r.status),[201,201]);
  assert.equal((await request('/api/orders',make('race-one'),undefined,pos)).status,200,'a retry does not deduct again');
  let now=await balance(item.id);assert.equal(now.quantity,-1);assert.equal(now.needsCount,true);
  const counted=await request('/api/inventory/counts',{operationId:crypto.randomUUID(),entries:[{itemId:item.id,amount:3}]},undefined,staff);
  assert.equal(counted.status,200,JSON.stringify(counted.data));
  now=await balance(item.id);assert.equal(now.quantity,3);assert.equal(now.needsCount,false);
}));

test('end-of-day counts convert grams, ask once for a recount when far off, and replay safely',()=>fixture(async({request,stock,balance,staff})=>{
  const shrimp=await stock('Shrimps',4.275),egg=await stock('Egg',73,'pcs'),butter=await stock('Butter',1,'pcs');
  const entries=[{itemId:shrimp.id,amount:427,unit:'g'},{itemId:egg.id,amount:68},{itemId:butter.id,amount:0}];
  const first=await request('/api/inventory/counts',{operationId:crypto.randomUUID(),entries},undefined,staff);
  assert.equal(first.status,409);assert.equal(first.data.code,'COUNT_CHECK');
  assert.deepEqual(first.data.checks.map(c=>[c.name,c.expected,c.entered]),[['Shrimps',4.275,0.427]]);
  assert.equal((await balance(egg.id)).quantity,73,'nothing is saved while a recount is pending');
  const fixed={operationId:crypto.randomUUID(),entries:[{...entries[0],amount:4170},entries[1],entries[2]]};
  const saved=await request('/api/inventory/counts',fixed,undefined,staff);
  assert.equal(saved.status,200,JSON.stringify(saved.data));assert.equal(saved.data.saved,3);
  assert.deepEqual(saved.data.differences.map(d=>[d.name,d.before,d.after]),[['Shrimps',4.275,4.17],['Egg',73,68],['Butter',1,0]]);
  assert.equal((await request('/api/inventory/counts',fixed,undefined,staff)).status,200);
  assert.equal((await balance(shrimp.id)).quantity,4.17);assert.equal((await balance(egg.id)).quantity,68);
  const kept=await request('/api/inventory/counts',{operationId:crypto.randomUUID(),entries:[{itemId:shrimp.id,amount:900,unit:'g'}],confirmed:[shrimp.id]},undefined,staff);
  assert.equal(kept.status,200);assert.equal((await balance(shrimp.id)).quantity,0.9);
  assert.equal((await request('/api/inventory/counts',{operationId:crypto.randomUUID(),entries:[{itemId:egg.id,amount:1},{itemId:egg.id,amount:2}]},undefined,staff)).status,400);
  const log=(await request(`/api/inventory/history?itemId=${egg.id}&kind=count`)).data.rows;
  assert.equal(log.length,1);assert.equal(log[0].note,'End-of-day count');assert.equal(log[0].change,-5);
  assert.ok((await request('/api/admin/inventory/reconciliation')).data.every(r=>r.difference===0));
}));

test('a by-weight sale needs its weight; a shortage in another ingredient does not stop it',()=>fixture(async({request,stock,balance,menu})=>{
  const fish=await stock('Fish',5),oil=await stock('Oil',0,'mL'),dish=menu.find(m=>m.pricing_mode==='weight');
  await request(`/api/admin/recipes/${dish.id}`,{ingredients:[{inventoryItemId:fish.id,qty:1,basis:'kg'},{inventoryItemId:oil.id,qty:10}]},'PUT');
  const body={clientId:'atomic-failure',deferredPayment:true,items:[{menuItemId:dish.id,qty:1,unitPriceCents:10000}]};
  assert.equal((await request('/api/orders',body)).status,400);
  assert.equal((await balance(fish.id)).quantity,5);assert.equal((await request('/api/inventory/history?kind=sold')).data.rows.length,0);
  assert.equal((await request('/api/orders',{...body,items:[{...body.items[0],weightValue:1,weightUnit:'kg'}]})).status,201);
  assert.equal((await balance(fish.id)).quantity,4);assert.equal((await balance(oil.id)).quantity,-10);
  assert.equal((await balance(oil.id)).needsCount,true);
}));

test('replacing the last order line does not reuse its captured recipe',()=>fixture(async({request,stock,balance,menu})=>{
  const a=await stock('Ingredient A'),b=await stock('Ingredient B');const [one,two]=menu.filter(m=>m.pricing_mode==='fixed').slice(0,2);
  await request(`/api/admin/recipes/${one.id}`,{ingredients:[{inventoryItemId:a.id,qty:1}]},'PUT');await request(`/api/admin/recipes/${two.id}`,{ingredients:[{inventoryItemId:b.id,qty:2}]},'PUT');
  const order=(await request('/api/orders',{clientId:'replace-line',deferredPayment:true,items:[{menuItemId:one.id,qty:1}]})).data;
  const edit=await request(`/api/orders/${order.id}`,{items:[{menuItemId:two.id,qty:1}],stockReason:'Unused',stockReturns:[{lineId:order.items[0].id,inventoryItemId:a.id,quantity:1}]},'PATCH');
  assert.equal(edit.status,200,JSON.stringify(edit.data));assert.notEqual(edit.data.order.items[0].id,order.items[0].id);
  assert.equal((await balance(a.id)).quantity,10);assert.equal((await balance(b.id)).quantity,8);
}));

test('additive migration backs up existing balances and survives reopening without replay',()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'rairock-inventory-migration-')),file=path.join(dir,'stock.db');let db=new DatabaseSync(file);
  try{
    db.exec(`CREATE TABLE inventory_items(id INTEGER PRIMARY KEY,quantity REAL,unit TEXT);INSERT INTO inventory_items VALUES(1,7.25,'portions');
      CREATE TABLE inventory_log(id INTEGER PRIMARY KEY,item_id INTEGER,change REAL,at TEXT);INSERT INTO inventory_log VALUES(1,1,7.25,'2026-01-01T00:00:00Z');
      CREATE TABLE menu_items(id INTEGER PRIMARY KEY);INSERT INTO menu_items VALUES(1);
      CREATE TABLE menu_recipes(menu_item_id INTEGER,inventory_item_id INTEGER,qty REAL);INSERT INTO menu_recipes VALUES(1,1,0.25);`);
    initInventory(db);
    const backups=fs.readdirSync(dir).filter(n=>n.endsWith('.bak'));assert.equal(backups.length,1);
    const backup=new DatabaseSync(path.join(dir,backups[0]),{readOnly:true});try{assert.equal(backup.prepare('SELECT quantity FROM inventory_items').get().quantity,7.25);}finally{backup.close();}
    db.prepare('INSERT INTO inventory_operations(id,fingerprint,response) VALUES(?,?,?)').run('persisted-op','fingerprint','{"ok":true}');db.close();db=new DatabaseSync(file);initInventory(db);
    assert.equal(db.prepare('SELECT quantity FROM inventory_items').get().quantity,7.25);
    assert.equal(db.prepare('SELECT COUNT(*) n FROM inventory_log').get().n,1);
    assert.equal(db.prepare('SELECT stock_mode FROM menu_items').get().stock_mode,'review');
    assert.deepEqual({...db.prepare('SELECT kind,by_piece FROM inventory_items').get()},{kind:'portion',by_piece:0});
    assert.equal(db.prepare('SELECT response FROM inventory_operations').get().response,'{"ok":true}');
    assert.equal(fs.readdirSync(dir).filter(n=>n.endsWith('.bak')).length,1);
  }finally{db.close();fs.rmSync(dir,{recursive:true,force:true});}
});

test('archived stock cannot be consumed by increasing an old captured recipe',()=>fixture(async({request,stock,balance,menu})=>{
  const ingredient=await stock('Retired ingredient'),dish=menu.find(m=>m.pricing_mode==='fixed');
  await request(`/api/admin/recipes/${dish.id}`,{ingredients:[{inventoryItemId:ingredient.id,qty:1}]},'PUT');
  const order=(await request('/api/orders',{clientId:'archive-recipe',deferredPayment:true,items:[{menuItemId:dish.id,qty:1}]})).data;
  assert.equal((await request(`/api/admin/inventory/${ingredient.id}`,{},'DELETE')).status,409,'active recipe links prevent archive');
  await request(`/api/admin/recipes/${dish.id}`,{mode:'untracked',ingredients:[]},'PUT');
  assert.equal((await request(`/api/admin/inventory/${ingredient.id}`,{},'DELETE')).status,200);
  const edit=await request(`/api/orders/${order.id}`,{items:[{id:order.items[0].id,menuItemId:dish.id,qty:2}]},'PATCH');
  assert.equal(edit.status,409);assert.match(edit.data.error,/archived/);
  const history=(await request(`/api/inventory/history?itemId=${ingredient.id}`)).data.rows;
  assert.equal(history[0].quantity_after,9);
}));

test('inventory staff and owners share recipe editing while other station permissions stay restricted',()=>fixture(async({app,request,stock,balance,menu,staff,pos})=>{
  const item=await stock('Prepared beef',10,'portions'),dish=menu.find(m=>m.pricing_mode==='fixed');
  const setup=await request('/api/inventory/recipe-setup',undefined,undefined,staff);
  assert.equal(setup.status,200);
  const version=setup.data.find(m=>m.id===dish.id).recipe_version;
  const body={operationId:crypto.randomUUID(),expectedVersion:version,mode:'packaged',ingredients:[{inventoryItemId:item.id,qty:1,basis:'portion'}]};
  assert.equal((await request(`/api/inventory/recipes/${dish.id}`,body,'PUT',staff)).status,200);
  assert.equal((await request(`/api/inventory/recipes/${dish.id}`,body,'PUT',staff)).status,200,'a retry remains safe');
  const links=(await request('/api/inventory/recipes')).data.filter(r=>r.menu_item_id===dish.id);
  assert.equal(links[0].inventory_item_id,item.id);assert.equal(links[0].qty,1);
  assert.equal((await request('/api/admin/recipes',undefined,undefined,staff)).status,403,'inventory access does not grant owner APIs');
  assert.equal((await request(`/api/inventory/recipes/${dish.id}`,{...body,operationId:crypto.randomUUID()},'PUT',pos)).status,403);
  const kitchen=await app.login('kitchen');
  assert.equal((await request('/api/inventory/recipe-setup',undefined,undefined,kitchen)).status,403);
  const order={clientId:'staff-linked-sale',deferredPayment:true,items:[{menuItemId:dish.id,qty:1}]};
  assert.equal((await request('/api/orders',order,undefined,pos)).status,201);assert.equal((await balance(item.id)).quantity,9);
  assert.equal((await request(`/api/inventory/recipes/${dish.id}`,{...body,operationId:crypto.randomUUID()},'PUT')).status,409,'owner cannot overwrite a newer staff recipe');
  assert.equal((await request(`/api/inventory/recipes/${dish.id}`,{...body,operationId:crypto.randomUUID(),expectedVersion:version+1,ingredients:[{inventoryItemId:item.id,qty:2,basis:'portion'}]},'PUT')).status,200);
  assert.equal((await request('/api/orders',{...order,clientId:'owner-linked-sale'},undefined,pos)).status,201);assert.equal((await balance(item.id)).quantity,7);
}));

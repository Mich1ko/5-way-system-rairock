import assert from 'node:assert/strict';
import test from 'node:test';
import { launch } from './support/server.mjs';

test('kitchen: Start all handles partial preparation; all items ready stay open until manual Done',async()=>{
  const app=await launch();
  try{
    const owner=await app.login('admin'),cook=await app.login('kitchen'),pos=await app.login('pos');
    const menu=(await app.request('/api/menu',owner)).data.items;
    const food=menu.filter(i=>i.sends_to_kitchen&&i.pricing_mode==='fixed').slice(0,2);
    const drink=menu.find(i=>!i.sends_to_kitchen&&i.pricing_mode==='fixed');
    const seatedAt=new Date().toISOString();
    for(const deferredPayment of [false,true]){
      const sale=await app.request('/api/orders',pos,{clientId:`manual-kitchen-${deferredPayment}`,deferredPayment,table:{tableId:1,guests:2,seatedAt},items:[...food.map((i,n)=>({menuItemId:i.id,qty:n+1,note:n?'Sauce separately':'No onions'})),...(drink?[{menuItemId:drink.id,qty:1}]:[])]});
      assert.equal(sale.status,201,JSON.stringify(sale.data));let order=sale.data;
      const path=`/api/orders/${order.id}/kitchen`,linePath=id=>`/api/orders/${order.id}/items/${id}/kitchen`;
      const write=async(url,body)=>{const r=await app.request(url,cook,{...body,expectedVersion:order.version},'PATCH');assert.equal(r.status,200,JSON.stringify(r.data));order=r.data;return r;};
      await write(linePath(order.items[0].id),{state:'ready'});
      const readyAt=order.items[0].kitchen_ready_at,startedAt=order.items[0].kitchen_started_at;
      assert.equal(order.kitchen_status,'preparing');
      await write(path,{status:'preparing'});
      assert.equal(order.kitchen_status,'preparing');assert.equal(order.items[0].kitchen_ready_at,readyAt);assert.equal(order.items[0].kitchen_started_at,startedAt);
      assert.equal(order.items[0].ready_qty,1);assert.ok(order.items[1].kitchen_started_at);assert.equal(order.items[1].kitchen_ready_at,null);
      if(drink)assert.equal(order.items.find(i=>i.menu_item_id===drink.id).kitchen_started_at,null);
      await write(path,{status:'preparing'}); // repeat-safe; ready items remain ready
      await write(linePath(order.items[1].id),{state:'ready'});
      assert.equal(order.kitchen_status,'preparing');assert.equal(order.kitchen_ready_at,null);
      assert.ok((await app.request('/api/kitchen/tickets',cook)).data.some(o=>o.id===order.id));
      assert.ok(!(await app.request('/api/pos/ready',pos)).data.some(o=>o.key.startsWith(`order:${order.id}:`)));
      const beforeDone=(await app.request('/api/tables',owner)).data.find(t=>t.id===1).party;
      assert.ok(beforeDone.kitchen.preparing>0);
      await write(linePath(order.items[0].id),{state:'waiting'});assert.equal(order.items[0].ready_qty,0); // undo before closing
      await write(path,{status:'preparing'});assert.equal(order.items[0].kitchen_ready_at,null);
      await write(linePath(order.items[0].id),{state:'ready'});
      await write(path,{status:'ready'});
      assert.equal(order.kitchen_status,'ready');assert.ok(order.kitchen_ready_at);
      assert.ok(!(await app.request('/api/kitchen/tickets',cook)).data.some(o=>o.id===order.id));
      assert.ok((await app.request('/api/pos/ready',pos)).data.some(o=>o.key.startsWith(`order:${order.id}:`)));
      assert.equal((await app.request(linePath(order.items[0].id),cook,{state:'waiting'},'PATCH')).status,409);
      assert.equal(order.status,deferredPayment?'open':'paid');assert.equal(order.items[0].note,'No onions');
    }
    const report=(await app.request('/api/admin/day',owner)).data;
    assert.equal(report.summary.order_count,1,'kitchen Done never collects payment');
    assert.equal(report.logs.filter(l=>l.action==='kitchen.done').length,2);
  }finally{await app.close();}
});

test('kitchen: rejects stale screens, voided orders, wrong roles and non-kitchen lines',async()=>{
  const app=await launch();
  try{
    const owner=await app.login('admin'),cook=await app.login('kitchen'),pos=await app.login('pos'),barista=await app.login('barista');
    const menu=(await app.request('/api/menu',owner)).data.items,food=menu.find(i=>i.sends_to_kitchen&&i.pricing_mode==='fixed');
    const make=async key=>(await app.request('/api/orders',owner,{clientId:key,items:[{menuItemId:food.id,qty:1}]})).data;
    const o=await make('stale-kitchen'),path=`/api/orders/${o.id}/kitchen`,itemPath=`/api/orders/${o.id}/items/${o.items[0].id}/kitchen`;
    for(const role of [pos,barista]){
      assert.equal((await app.request(path,role,{status:'preparing',station:'kitchen'},'PATCH')).status,role===pos?401:403);
      assert.equal((await app.request(itemPath,role,{state:'ready',station:'kitchen'},'PATCH')).status,role===pos?401:403);
    }
    const started=await app.request(path,cook,{status:'preparing',expectedVersion:o.version},'PATCH');assert.equal(started.status,200);
    for(const [url,body] of [[path,{status:'ready'}],[itemPath,{state:'ready'}]])assert.equal((await app.request(url,cook,{...body,expectedVersion:o.version},'PATCH')).status,409);
    assert.equal((await app.request(itemPath,cook,{state:'invalid'},'PATCH')).status,400);
    assert.equal((await app.request(`/api/orders/${o.id}/items/999999/kitchen`,cook,{state:'ready'},'PATCH')).status,404);
    const after=(await app.request('/api/kitchen/tickets',cook)).data.find(i=>i.id===o.id);assert.equal(after.items[0].kitchen_ready_at,null);
    assert.equal((await app.request(`/api/orders/${o.id}/void`,owner,{reason:'Cancelled by customer'})).status,200);
    for(const status of ['preparing','ready'])assert.equal((await app.request(path,cook,{status},'PATCH')).status,409);
    assert.equal((await app.request(itemPath,cook,{state:'ready'},'PATCH')).status,409);
    const previousDay=new Date(Date.now()-86400000).toISOString();
    const unpaid=(await app.request('/api/orders',owner,{clientId:'cancelled-unpaid-kitchen',deferredPayment:true,createdAt:previousDay,table:{tableId:1,guests:2,seatedAt:previousDay},items:[{menuItemId:food.id,qty:1}]})).data;
    assert.ok((await app.request('/api/kitchen/tickets',cook)).data.some(o=>o.id===unpaid.id),'unpaid overnight kitchen work remains visible');
    await app.request(`/api/orders/${unpaid.id}/void`,owner,{reason:'Customer left'});
    assert.equal((await app.request(`/api/orders/${unpaid.id}/kitchen`,cook,{status:'ready'},'PATCH')).status,409);
  }finally{await app.close();}
});

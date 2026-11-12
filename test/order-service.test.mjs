import assert from 'node:assert/strict';
import test from 'node:test';
import { launch } from './support/server.mjs';
import { totals } from '../dining-domain.js';
import { receiptBytes } from '../receipt-printing.js';

test('shared discounts apply only to selected quantities and eligible diner shares',()=>{
  const discount={kind:'shared',value:2000,label:'Senior',diners:5,seniors:2,pwd:0,reason:'Two eligible diners'};
  const visit={discount,submissions:[{lines:[{qty:2,unit_price_cents:50000},{qty:1,unit_price_cents:20000,discount_eligible_qty:0}]}]};
  const bill=totals(visit);
  assert.equal(bill.subtotal_cents,120000);assert.equal(bill.discount_cents,8000);assert.equal(bill.total_cents,112000);
  assert.equal(totals({...visit,discount:{...discount,diners:4}}).discount_cents,10000);
  assert.equal(totals({...visit,discount:{...discount,seniors:1,pwd:1,label:'Senior / PWD'}}).discount_cents,8000);
  for(const change of [{diners:0},{seniors:6},{seniors:0},{pwd:0.5},{value:10001}])assert.throws(()=>totals({...visit,discount:{...discount,...change}}));
  assert.throws(()=>totals({...visit,submissions:[{lines:[{qty:1,unit_price_cents:100,discount_eligible_qty:2}]}]}));
  assert.equal(totals({discount:{...discount,value:1000,diners:10,seniors:7},submissions:[{lines:[{qty:1,unit_price_cents:7}]}]}).discount_cents,0,'round the final deduction once, not each diner share');
});

test('completed orders reach the kitchen unpaid, then settle once with shared discounts and a final receipt',async()=>{
  const app=await launch();
  try{
    const owner=await app.login('admin'),pos=await app.login('pos'),kitchen=await app.login('kitchen'),waiter=await app.login('waiter');
    const request=(url,body,method)=>app.request(url,pos,body,method);
    const meal=(await app.request('/api/menu/requests',owner,{name:'Shared meal',category:'Seafood',priceCents:50000,sendsToKitchen:true})).data;
    const separate=(await app.request('/api/menu/requests',owner,{name:'Separate meal',category:'Seafood',priceCents:20000,sendsToKitchen:true})).data;
    const stock=(await app.request('/api/inventory/items',owner,{name:'Test ingredient',unit:'kg',quantity:10,threshold:1})).data;
    await app.request(`/api/admin/recipes/${meal.id}`,owner,{ingredients:[{inventoryItemId:stock.id,qty:1}]},'PUT');
    const body={clientId:'completed-before-payment',deferredPayment:true,table:{tableId:1,guests:5,seatedAt:new Date().toISOString()},items:[{menuItemId:meal.id,qty:2,note:'No onions'},{menuItemId:separate.id,qty:1,note:'Sauce separately'}]};
    const completed=await request('/api/orders',body),order=completed.data;
    assert.equal(completed.status,201);assert.equal(order.status,'open');assert.match(order.receipt_label,/^O-/);
    assert.equal(order.cash_tendered_cents,null);assert.equal((await request('/api/pos/today')).data.summary.order_count,0);
    assert.equal((await request('/api/pos/today')).data.orders.length,0);
    assert.equal((await request('/api/pos/unpaid')).data.length,1);
    assert.equal((await app.request('/api/kitchen/tickets',kitchen)).data[0].id,order.id);
    assert.equal((await request('/api/tables/1/bill-out',{})).status,409);
    assert.equal((await request('/api/orders',body)).data.id,order.id);
    assert.equal((await app.request('/api/inventory',owner)).data.find(i=>i.id===stock.id).quantity,8);
    const copy=receiptBytes(order).toString('ascii');assert.match(copy,/CASHIER ORDER COPY - UNPAID/);assert.ok(!copy.includes('Receipt #'));
    await app.request(`/api/orders/${order.id}/kitchen`,kitchen,{status:'ready'},'PATCH');
    const discount={kind:'shared',value:2000,label:'Senior',diners:5,seniors:2,pwd:0,reason:'Verified two IDs'};
    const payment={clientId:'payment-once',orderClientId:order.client_id,cashTenderedCents:120000,expectedTotalCents:112000,discount,allocations:[{id:order.items[0].id,qty:2},{id:order.items[1].id,qty:0}]};
    assert.equal((await request(`/api/orders/${order.id}/settle`,{...payment,expectedTotalCents:120000})).status,409);
    assert.equal((await request(`/api/orders/${order.id}/settle`,{...payment,cashTenderedCents:100000})).status,400);
    assert.equal((await app.request(`/api/orders/${order.id}/settle`,waiter,payment)).status,403,'the waiter tablet cannot take payment');
    assert.equal((await app.request('/api/pos/pay-completed',waiter,payment)).status,403);
    const paid=await request('/api/pos/pay-completed',payment);
    assert.equal(paid.status,200,JSON.stringify(paid.data));assert.equal(paid.data.status,'paid');assert.equal(paid.data.receipt_no,1001);
    assert.equal(paid.data.discount_cents,8000);assert.equal(paid.data.total_cents,112000);assert.equal(paid.data.change_cents,8000);
    assert.equal(paid.data.kitchen_status,'ready');assert.equal(paid.data.items[0].note,'No onions');assert.equal(paid.data.items[1].discount_eligible_qty,0);
    assert.ok(paid.data.ordered_at);assert.match(receiptBytes(paid.data).toString('ascii'),/2 of 5 diners at 20%/);
    assert.equal((await request('/api/pos/pay-completed',payment)).data.id,order.id);
    assert.equal((await request('/api/pos/pay-completed',{...payment,clientId:'second-device-payment'})).status,409);
    assert.equal((await request('/api/pos/today')).data.summary.order_count,1);
    assert.equal((await request('/api/pos/unpaid')).data.length,0);
    assert.equal((await app.request('/api/inventory',owner)).data.find(i=>i.id===stock.id).quantity,8,'payment does not deduct stock twice');
    assert.equal((await request('/api/tables/1/bill-out',{})).status,200);
    const cancelled=(await request('/api/orders',{...body,clientId:'cancel-unpaid',table:null})).data;
    assert.equal((await request(`/api/orders/${cancelled.id}/void`,{reason:'Customer left',stockReason:'Prepared food wasted',stockReturns:cancelled.items.filter(i=>i.menu_item_id===meal.id).map(i=>({lineId:i.id,inventoryItemId:stock.id,quantity:0}))})).data.status,'cancelled');
    const report=(await request('/api/pos/today')).data;assert.equal(report.summary.void_count,0);assert.equal(report.orders.length,1);
    const orderedAt=new Date(Date.now()-120000).toISOString(),paidAt=new Date(Date.now()-60000).toISOString();
    const delayed=(await request('/api/orders',{...body,clientId:'offline-recorded-time',createdAt:orderedAt,table:null})).data;
    const delayedPayment=await request('/api/pos/pay-completed',{clientId:'offline-recorded-payment',orderClientId:delayed.client_id,createdAt:paidAt,cashTenderedCents:120000,expectedTotalCents:120000});
    assert.equal(delayedPayment.data.ordered_at,orderedAt);assert.equal(delayedPayment.data.created_at,paidAt,'offline payment keeps the recorded collection time');
  }finally{await app.close();}
});

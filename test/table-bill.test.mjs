import assert from 'node:assert/strict';
import test from 'node:test';
import { calculateTableBill } from '../table-bill.js';
import { launch } from './support/server.mjs';
import { receiptBytes } from '../receipt-printing.js';

test('table discounts allocate exact cents without negatives and preserve existing discounts by default',()=>{
  const orders=Array.from({length:5},(_,n)=>({id:n,status:'open',discount_json:'null',items:[{id:n,qty:1,unit_price_cents:1}]}));
  const bill=calculateTableBill(orders,{kind:'fixed',value:3,label:'',reason:'Small bill'});
  assert.deepEqual(bill.entries.map(e=>e.discount_cents),[1,1,1,0,0]);assert.equal(bill.total_cents,2);
  for(const e of bill.entries)assert.ok(e.total_cents>=0);
  orders[0].discount_json=JSON.stringify({kind:'percent',value:10000,label:'',reason:'Original'});
  assert.equal(calculateTableBill(orders).total_cents,4);
  assert.throws(()=>calculateTableBill(orders,null,[{id:999,qty:0}]));
  const large=orders.slice(0,2).map(o=>({...o,items:o.items.map(i=>({...i,unit_price_cents:10000}))}));
  assert.equal(calculateTableBill(large,{kind:'fixed',value:15000,label:'',reason:'Table total'}).total_cents,5000);
});

test('table bill pays all outstanding orders atomically, preserves preparation/stock and replays safely',async()=>{
  const app=await launch();try{
    const owner=await app.login('admin'),pos=await app.login('pos'),kitchen=await app.login('kitchen');
    const meal=(await app.request('/api/menu/requests',owner,{name:'Table bill meal',category:'Seafood',priceCents:10000,sendsToKitchen:true})).data;
    const ingredient=(await app.request('/api/inventory/items',owner,{name:'Bill ingredient',unit:'portions',quantity:10,threshold:1})).data;
    await app.request(`/api/admin/recipes/${meal.id}`,owner,{ingredients:[{inventoryItemId:ingredient.id,qty:1}]},'PUT');
    const table={tableId:1,guests:5,seatedAt:new Date().toISOString()};
    const create=async id=>(await app.request('/api/orders',pos,{clientId:id,deferredPayment:true,table,items:[{menuItemId:meal.id,qty:1,note:'Sauce on side'}]})).data;
    const a=await create('table-bill-a'),b=await create('table-bill-b');
    assert.equal((await app.request('/api/tables/1/bill',kitchen)).status, 403);
    const view=(await app.request('/api/tables/1/bill',pos)).data;
    await app.request(`/api/orders/${a.id}/kitchen`,kitchen,{status:'preparing'},'PATCH');
    const body={clientId:'table-payment-once',expectedBill:view.revision,expectedTotalCents:19200,cashTenderedCents:20000,discount:{kind:'shared',value:2000,label:'Senior',diners:5,seniors:2,pwd:0,reason:'Two IDs'},allocations:[{id:b.items[0].id,qty:0}]};
    assert.equal((await app.request('/api/tables/1/pay-bill',pos,{...body,cashTenderedCents:1})).status,400);
    assert.equal((await app.request('/api/pos/unpaid',pos)).data.length,2);
    const result=await app.request('/api/tables/1/pay-bill',pos,body);assert.equal(result.status,200,JSON.stringify(result.data));
    assert.equal(result.data.receipts.length,2);assert.equal(result.data.receipt.total_cents,19200);assert.equal(result.data.receipt.change_cents,800);
    assert.equal(result.data.receipt.items.length,2);assert.equal(result.data.receipts[0].kitchen_status,'preparing');
    assert.match(receiptBytes(result.data.receipts[0]).toString('ascii'),/2 of 5 diners at 20%/);
    assert.equal((await app.request('/api/tables',pos)).data[0].party,null);
    assert.equal((await app.request('/api/pos/today',pos)).data.summary.order_count,2);
    assert.equal((await app.request('/api/inventory',owner)).data.find(i=>i.id===ingredient.id).quantity,8);
    assert.deepEqual((await app.request('/api/tables/1/pay-bill',pos,body)).data,result.data);
    assert.equal((await app.request('/api/tables/1/pay-bill',pos,{...body,clientId:'different-device'})).status,409);
    assert.equal((await app.request('/api/tables/1/pay-bill',pos,{...body,cashTenderedCents:30000})).status,409);
  }finally{await app.close();}
});

test('new orders or other payment invalidate the bill; previously paid orders are never collected again',async()=>{
  const app=await launch();try{
    const owner=await app.login('admin'),pos=await app.login('pos');
    const meal=(await app.request('/api/menu/requests',owner,{name:'Bill changes',category:'Meals',priceCents:5000,sendsToKitchen:true})).data;
    const table={tableId:1,guests:2,seatedAt:new Date().toISOString()};
    const create=async(id,deferredPayment=true)=>(await app.request('/api/orders',pos,{clientId:id,deferredPayment,...(deferredPayment?{}:{cashTenderedCents:5000}),table,items:[{menuItemId:meal.id,qty:1}]})).data;
    await create('already-paid',false);await create('still-open');
    const old=(await app.request('/api/tables/1/bill',pos)).data;
    const extra=await create('added-later');
    const body={clientId:'review-required',expectedBill:old.revision,expectedTotalCents:5000,cashTenderedCents:5000};
    assert.equal((await app.request('/api/tables/1/pay-bill',pos,body)).status,409);
    assert.equal((await app.request('/api/pos/unpaid',pos)).data.length,2);
    const latest=(await app.request('/api/tables/1/bill',pos)).data,bill=calculateTableBill(latest.orders);
    assert.equal(bill.paid_cents,5000);assert.equal(bill.total_cents,10000);
    const result=await app.request('/api/tables/1/pay-bill',pos,{...body,expectedBill:latest.revision,expectedTotalCents:10000,cashTenderedCents:10000});
    assert.equal(result.status,200,JSON.stringify(result.data));assert.equal(result.data.receipt.total_cents,10000);assert.equal(result.data.receipt.items.length,2);
    assert.ok(result.data.receipts.some(o=>o.id===extra.id));assert.equal((await app.request('/api/pos/today',pos)).data.summary.order_count,3);
    table.seatedAt=new Date().toISOString();await create('next-party-paid',false);
    // Retrying an older successful bill cannot release a newly occupied table.
    await app.request('/api/tables/1/pay-bill',pos,{...body,expectedBill:latest.revision,expectedTotalCents:10000,cashTenderedCents:10000});
    assert.ok((await app.request('/api/tables',pos)).data[0].party);
    const paidView=(await app.request('/api/tables/1/bill',pos)).data;
    const released=await app.request('/api/tables/1/pay-bill',pos,{clientId:'release-paid-only',expectedBill:paidView.revision,expectedTotalCents:0,cashTenderedCents:0});
    assert.equal(released.status,200,JSON.stringify(released.data));assert.equal(released.data.receipt,null);
    assert.equal((await app.request('/api/pos/today',pos)).data.summary.order_count,4);
    assert.equal((await app.request('/api/tables',pos)).data[0].party,null);
  }finally{await app.close();}
});

test('the till gets each table bill to keep for offline bill out, and an offline payment keeps the time it was taken',async()=>{
  const app=await launch();try{
    const owner=await app.login('admin'),pos=await app.login('pos'),kitchen=await app.login('kitchen');
    const meal=(await app.request('/api/menu/requests',owner,{name:'Offline bill meal',category:'Seafood',priceCents:7000,sendsToKitchen:true})).data;
    const ago=minutes=>new Date(Date.now()-minutes*60_000).toISOString();
    const table={tableId:1,guests:2,seatedAt:ago(30)};
    for(const id of ['offline-a','offline-b'])assert.equal((await app.request('/api/orders',pos,{clientId:id,deferredPayment:true,createdAt:ago(30),table,items:[{menuItemId:meal.id,qty:1}]})).status,201);
    const copy=(await app.request('/api/tables',pos)).data[0].party.bill,live=(await app.request('/api/tables/1/bill',pos)).data;
    assert.equal(copy.revision,live.revision);assert.equal(copy.orders.length,2);assert.equal(copy.taxRate,live.taxRate);
    assert.equal(calculateTableBill(copy.orders,undefined,[],copy.taxRate).total_cents,14000);
    assert.equal((await app.request('/api/tables',kitchen)).data[0].party.bill,undefined,'the kitchen gets no bills');
    const paidAt=ago(20),body={clientId:'offline-table-payment',expectedBill:copy.revision,expectedTotalCents:14000,cashTenderedCents:15000,paidAt};
    const result=await app.request('/api/tables/1/pay-bill',pos,body);assert.equal(result.status,200,JSON.stringify(result.data));
    assert.deepEqual(result.data.receipts.map(o=>o.created_at),[paidAt,paidAt]);assert.deepEqual(result.data.receipts.map(o=>o.billed_out_at),[paidAt,paidAt]);
    assert.equal(result.data.receipt.change_cents,1000);
    // Sent again after a lost response, it returns the same payment.
    assert.deepEqual((await app.request('/api/tables/1/pay-bill',pos,body)).data,result.data);
    // Counted once, on the day it was paid (20 minutes ago can be yesterday).
    const day=new Date(Date.parse(paidAt)+8*3600000).toISOString().slice(0,10);
    assert.equal((await app.request(`/api/admin/sales-report?from=${day}&to=${day}`,owner)).data.summary.orders,2);
  }finally{await app.close();}
});

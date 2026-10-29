import assert from 'node:assert/strict';
import test from 'node:test';
import { launch } from './support/server.mjs';
import { receiptBytes, kitchenSlipBytes } from '../receipt-printing.js';

test('item notes remain independent, reach the kitchen and receipts, and survive receipt edits', async () => {
  const app = await launch();
  try {
    const owner = await app.login('admin'), pos = await app.login('pos'), kitchen = await app.login('kitchen');
    const menu = (await app.request('/api/menu',pos)).data.items;
    const item = menu.find(m=>m.sends_to_kitchen && m.pricing_mode==='fixed');
    const body = {clientId:'noted-order',items:[{menuItemId:item.id,qty:2,note:'No onions'},{menuItemId:item.id,qty:1,note:'Sauce on the side'}]};
    const sale = await app.request('/api/orders',pos,body);
    assert.equal(sale.status,201);assert.equal(sale.data.items.length,2);
    assert.equal(sale.data.items[0].note,'No onions');assert.equal(sale.data.items[1].note,'Sauce on the side');
    assert.equal((await app.request('/api/kitchen/tickets',kitchen)).data[0].items[1].note,'Sauce on the side');
    for(const bytes of [receiptBytes(sale.data),kitchenSlipBytes(sale.data)]) {
      assert.match(bytes.toString('ascii'),/No onions/);assert.match(bytes.toString('ascii'),/Sauce on the side/);
    }
    await app.request(`/api/orders/${sale.data.id}/kitchen`,kitchen,{status:'ready'},'PATCH');
    const edited = await app.request(`/api/orders/${sale.data.id}`,pos,{items:sale.data.items.map(i=>({id:i.id,menuItemId:i.menu_item_id,qty:i.qty,note:i.id===sale.data.items[0].id?'No garlic':i.note}))},'PATCH');
    assert.equal(edited.status,200);assert.equal(edited.data.order.kitchen_status,'new');
    assert.equal(edited.data.order.items[0].note,'No garlic');assert.equal(edited.data.order.items[1].note,'Sauce on the side');
    const unchanged = await app.request(`/api/orders/${sale.data.id}`,owner,{items:edited.data.order.items.map(i=>({id:i.id,menuItemId:i.menu_item_id,qty:i.qty+1}))},'PATCH');
    assert.equal(unchanged.data.order.items[0].note,'No garlic');
    assert.equal((await app.request('/api/orders',pos,{...body,clientId:'invalid-note',items:[{menuItemId:item.id,qty:1,note:'a'.repeat(301)}]})).status,400);
  }finally{await app.close();}
});

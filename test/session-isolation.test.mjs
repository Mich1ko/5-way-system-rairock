import test from 'node:test';
import assert from 'node:assert/strict';
import { io } from 'socket.io-client';
import { launch } from './support/server.mjs';

test('screen logins coexist in one browser cookie jar and logout preserves other screens',async()=>{
  const app=await launch(),jar=new Map();const sockets=[];
  try{
    const request=async(path,screen,body,method)=>{
      const response=await fetch(app.base+'/rairock'+path,{method:method??(body?'POST':'GET'),headers:{cookie:[...jar].map(([k,v])=>`${k}=${v}`).join('; '),...(screen?{'X-Rairock-Screen':screen}:{}),...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined});
      for(const cookie of response.headers.getSetCookie()){const [name,value]=cookie.split(';')[0].split('=');if(value)jar.set(name,value);else jar.delete(name);}
      return {status:response.status,data:await response.json()};
    };
    for(const role of ['kitchen','pos','waiter','inventory','admin']){
      const secret=role==='admin'?'test-password':role==='kitchen'?'8765':'5678';
      assert.equal((await request('/api/login',null,{role,secret})).status,200);
    }
    for(const role of ['kitchen','pos','waiter','inventory','admin'])assert.equal((await request('/api/me?role='+role,role)).data.role,role);
    assert.equal((await request('/api/admin/inventory','kitchen')).status,403,'a kitchen tab cannot borrow a signed-in owner’s permission');
    // The cashier's Stock tab reads stock, but menu stock links stay with the inspector and the owner.
    assert.equal((await request('/api/inventory','pos')).status,200);
    assert.equal((await request('/api/inventory/recipes','pos')).status,403);
    const menu=(await request('/api/menu','pos')).data.items.find(m=>m.sends_to_kitchen&&m.pricing_mode==='fixed');
    const sale=await request('/api/orders','pos',{clientId:'coexisting-stations',deferredPayment:true,items:[{menuItemId:menu.id,qty:1}]});assert.equal(sale.status,201);
    const tickets=await request('/api/kitchen/tickets?station=kitchen','kitchen');assert.equal(tickets.status,200);assert.ok(tickets.data.some(t=>t.id===sale.data.id));
    const update=await request(`/api/orders/${sale.data.id}/kitchen`,'kitchen',{station:'kitchen',status:'preparing',expectedStationVersion:sale.data.kitchen_prep_version},'PATCH');assert.equal(update.status,200);
    assert.equal((await request('/api/menu','pos')).status,200);
    for(const screen of ['pos','kitchen']){
      const socket=io(app.base,{autoConnect:false,transports:['websocket'],auth:{store:'rairock',screen},extraHeaders:{Cookie:[...jar].map(([k,v])=>`${k}=${v}`).join('; ')}});sockets.push(socket);
      await new Promise((resolve,reject)=>{socket.once('connect',resolve);socket.once('connect_error',reject);socket.connect();});
    }
    await request('/api/logout','inventory',{});
    assert.equal(jar.has('session_rairock_inventory'),false);
    assert.equal((await request('/api/me?role=kitchen','kitchen')).data.role,'kitchen');
    await request('/api/logout','admin',{});
    assert.equal((await request('/api/me?role=admin','admin')).status,401);
    assert.equal((await request('/api/me?role=pos','pos')).data.role,'pos');
    await request('/api/logout','kitchen',{});
    assert.equal((await request('/api/me?role=kitchen','kitchen')).status,401);
    assert.equal((await request('/api/me?role=pos','pos')).data.role,'pos');
  }finally{for(const socket of sockets)socket.disconnect();await app.close();}
});

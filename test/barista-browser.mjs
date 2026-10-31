import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { chromium, webkit, expect } from '@playwright/test';
import { launch } from './support/server.mjs';

const executablePath=process.env.PLAYWRIGHT_EXECUTABLE_PATH||['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe','C:/Program Files/Google/Chrome/Application/chrome.exe'].find(p=>fs.existsSync(p));
async function fixture(run,seedWaiting=false){const app=await launch();let browser;try{
  const engine=process.env.BARISTA_BROWSER==='webkit'?webkit:chromium;
  browser=await engine.launch({headless:true,...(engine===chromium&&executablePath?{executablePath}:{})});
  const context=await browser.newContext({hasTouch:true,isMobile:true,deviceScaleFactor:1,viewport:{width:1280,height:800},serviceWorkers:'block'});
  await context.request.post(app.base+'/rairock/api/login',{data:{role:'admin',secret:'test-password'}});
  await context.addInitScript(()=>{
    window.stationBytes=[];
    const device={productName:'Test thermal',opened:false,configuration:{interfaces:[{interfaceNumber:0,claimed:true,alternate:{interfaceClass:7,endpoints:[{direction:'out',type:'bulk',endpointNumber:1}]}}]},async open(){this.opened=true;},async claimInterface(){},async transferOut(endpoint,bytes){window.stationBytes.push(...bytes);return{status:'ok',bytesWritten:bytes.length};}};
    Object.defineProperty(navigator,'usb',{configurable:true,value:{getDevices:async()=>[device],requestDevice:async()=>device}});
  });
  const food=await(await context.request.post(app.base+'/rairock/api/menu/requests',{data:{name:'Station grilled fish',category:'Seafood',priceCents:25000,sendsToKitchen:true}})).json();
  const drink=await(await context.request.post(app.base+'/rairock/api/menu/requests',{data:{name:'Station mango juice',category:'Beverages',priceCents:9000,sendsToKitchen:false}})).json();
  let waiting;
  if(seedWaiting){waiting=await(await context.request.post(app.base+'/rairock/api/orders',{data:{clientId:'existing-before-station-printing',deferredPayment:true,items:[{menuItemId:food.id,qty:1},{menuItemId:drink.id,qty:1}]}})).json();
    const response=await context.request.patch(app.base+'/rairock/api/orders/'+waiting.id,{data:{items:waiting.items.map(i=>({id:i.id,menuItemId:i.menu_item_id,qty:i.qty,note:'Existing revised note'}))}});assert(response.ok(),await response.text());}
  const kitchen=await context.newPage(),barista=await context.newPage(),pos=await context.newPage(),errors=[];
  for(const p of [kitchen,barista,pos])p.on('pageerror',e=>errors.push(e.message));
  for(const [page,station] of [[kitchen,'kitchen'],[barista,'barista']]){await page.goto(app.base+'/rairock/'+station);await page.getByRole('button',{name:`Tap to start ${station} display`}).tap();}
  await run({app,context,kitchen,barista,pos,food,drink,waiting});assert.deepEqual(errors,[]);
}finally{await browser?.close();await app.close();}}
async function shot(page,name){if(!process.env.RAIROCK_SCREENSHOT_DIR)return;fs.mkdirSync(process.env.RAIROCK_SCREENSHOT_DIR,{recursive:true});await page.screenshot({path:path.join(process.env.RAIROCK_SCREENSHOT_DIR,name+'.png')});}
const bytes=page=>page.evaluate(()=>String.fromCharCode(...window.stationBytes));

test('cashier prints a mixed order; food and drinks reach only their own screen/printer and close independently',{timeout:120000},async()=>fixture(async({app,context,kitchen,barista,pos,food,drink})=>{
  for(const page of [kitchen,barista]){
    await page.getByRole('button',{name:/^Printer/}).tap();
    await expect(page.getByLabel('Print every new order as it arrives')).toBeChecked();
    await page.getByLabel('Printer type').selectOption('usb');await page.getByLabel('Print every new order as it arrives').check();
    await page.getByRole('button',{name:'Connect',exact:true}).tap();await page.getByRole('button',{name:'Done',exact:true}).tap();
  }
  await pos.goto(app.base+'/rairock/pos');await pos.getByRole('button',{name:/^Table 1, .*free$/}).tap();await pos.getByRole('button',{name:'Yes, Table 1',exact:true}).tap();
  await pos.getByRole('button',{name:'More',exact:true}).tap();await pos.getByRole('button',{name:'Printer',exact:true}).tap();
  await pos.getByLabel('Print method',{exact:true}).selectOption('usb');await pos.getByLabel('RaiRock logo on tablet and browser receipts').uncheck();
  await pos.getByLabel('Kitchen slip',{exact:true}).selectOption('always');await pos.getByRole('button',{name:'Connect printer',exact:true}).tap();await pos.getByRole('button',{name:'Done',exact:true}).tap();
  for(const item of [food,drink]){await pos.getByRole('searchbox',{name:'Search the menu'}).fill(item.name);await pos.getByRole('button',{name:new RegExp('^'+item.name+',')}).tap();}
  await pos.getByRole('button',{name:'Add note for '+drink.name,exact:true}).tap();await pos.getByLabel('Preparation note (optional)').fill('Less ice');await pos.getByRole('button',{name:'Save note',exact:true}).tap();
  await pos.getByRole('button',{name:'Next: Send order',exact:true}).tap();await pos.getByRole('button',{name:'Send order & tickets',exact:true}).tap();
  await expect(kitchen.locator('.ticket')).toContainText(food.name);await expect(kitchen.locator('.ticket')).not.toContainText(drink.name);
  await expect(barista.locator('.ticket')).toContainText(drink.name);await expect(barista.locator('.ticket')).not.toContainText(food.name);await expect(barista.locator('.ticket')).toContainText('Less ice');
  await expect(barista.locator('.topbar')).toContainText('Barista');await expect(kitchen.locator('.topbar')).toContainText('Kitchen');await expect(barista.locator('.pos-shell')).toHaveCount(0);await expect(barista.getByRole('searchbox')).toHaveCount(0);await expect(barista.getByLabel('Cash received',{exact:true})).toHaveCount(0);
  await expect.poll(()=>bytes(kitchen)).toContain('KITCHEN ORDER');await expect.poll(()=>bytes(barista)).toContain('BARISTA ORDER');
  assert.ok(!(await bytes(kitchen)).includes(drink.name));assert.ok(!(await bytes(barista)).includes(food.name));
  await expect.poll(()=>bytes(pos)).toContain('BARISTA ORDER');const cashierPrint=await bytes(pos);
  const kitchenSlip=cashierPrint.split('KITCHEN ORDER')[1].split('BARISTA ORDER')[0];assert.ok(kitchenSlip.includes(food.name));assert.ok(!kitchenSlip.includes(drink.name));
  assert.ok(!cashierPrint.split('BARISTA ORDER')[1].includes(food.name));
  for(const [width,height] of [[600,960],[768,1024],[800,500],[1024,600],[1280,800]]){
    await barista.setViewportSize({width,height});await expect(barista.locator('.ticket').getByRole('button',{name:'Start all',exact:true})).toBeInViewport({ratio:.99});await expect(barista.locator('.ticket').getByRole('button',{name:'Done',exact:true})).toBeInViewport({ratio:.99});
    assert(await barista.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1&&document.documentElement.scrollHeight<=innerHeight+1));await shot(barista,`barista-queue-${width}x${height}`);
  }
  await barista.getByRole('button',{name:'Start all',exact:true}).tap();await expect(barista.locator('.ticket-item')).toContainText('Making');
  await barista.locator('.ticket-item').tap();await expect(barista.locator('.ticket')).toContainText('press Done');
  await barista.getByRole('button',{name:'Done',exact:true}).tap();await expect(barista.locator('.ticket')).toHaveCount(0);await expect(kitchen.locator('.ticket')).toHaveCount(1);
  await expect(pos.locator('.pickup')).toContainText('Barista');await expect(pos.locator('.pickup')).toContainText(drink.name);
  await kitchen.getByRole('button',{name:'Start all',exact:true}).tap();await kitchen.getByRole('button',{name:'Done',exact:true}).tap();await expect(kitchen.locator('.ticket')).toHaveCount(0);
  assert.equal((await(await context.request.get(app.base+'/rairock/api/admin/day')).json()).summary.order_count,0);
  await pos.getByRole('button',{name:/^Table 1, .*occupied/}).tap();await pos.getByRole('button',{name:'Exact',exact:true}).tap();await pos.getByRole('button',{name:'Pay & print receipt',exact:true}).tap();
  assert.equal((await(await context.request.get(app.base+'/rairock/api/admin/day')).json()).summary.order_count,1);
}));

test('barista reconnects to queued drinks, reload keeps its printer separate, and edits reopen only the affected station',{timeout:90000},async()=>fixture(async({app,context,kitchen,barista,food,drink})=>{
  const owner=await app.login('admin');
  const create=async id=>(await app.request('/api/orders',owner,{clientId:id,deferredPayment:true,items:[{menuItemId:food.id,qty:1},{menuItemId:drink.id,qty:1}]})).data;
  const first=await create('barista-reconnect-1');await expect(barista.locator('.ticket')).toHaveCount(1);
  await context.setOffline(true);await expect(barista.locator('.offline-banner')).toBeVisible();await expect(barista.getByRole('button',{name:'Start all',exact:true})).toBeDisabled();
  await create('barista-reconnect-2');await context.setOffline(false);await expect(barista.locator('.ticket')).toHaveCount(2,{timeout:15000});
  const firstTicket=barista.locator('.ticket').filter({hasText:first.receipt_label});await firstTicket.getByRole('button',{name:'Start all',exact:true}).tap();await firstTicket.getByRole('button',{name:'Done',exact:true}).tap();await expect(barista.locator('.ticket')).toHaveCount(1);
  await expect(kitchen.locator('.ticket')).toHaveCount(2);
  const current=(await app.request('/api/orders/'+first.id,owner)).data;
  const updated=await app.request('/api/orders/'+first.id,owner,{items:current.items.map(i=>({id:i.id,menuItemId:i.menu_item_id,qty:i.qty,note:i.prep_station==='barista'?'No ice':i.note}))},'PATCH');assert.equal(updated.status,200,JSON.stringify(updated.data));
  await expect(barista.locator('.ticket')).toHaveCount(2);await expect(firstTicket).toContainText('No ice');
  await barista.reload();await barista.getByRole('button',{name:'Tap to start barista display'}).tap();await expect(barista.locator('.ticket')).toHaveCount(2);
  await app.request('/api/orders/'+first.id+'/void',owner,{reason:'Cancelled drink and food'});await expect(barista.locator('.ticket')).toHaveCount(1);await expect(kitchen.locator('.ticket')).toHaveCount(1);
  await expect(barista.locator('.ticket')).not.toContainText(food.name);
}));


test('station auto printing defaults on, skips existing edited tickets, isolates revisions and respects explicit off',{timeout:90000},async()=>fixture(async({app,context,kitchen,barista,food,drink,waiting})=>{
  for(const page of [kitchen,barista]){
    await expect(page.locator('.ticket')).toContainText('Existing revised note');
    await page.getByRole('button',{name:/^Printer/}).tap();
    await expect(page.getByLabel('Print every new order as it arrives')).toBeChecked();
    await page.getByLabel('Printer type').selectOption('usb');await page.getByRole('button',{name:'Connect',exact:true}).tap();await page.getByRole('dialog').getByRole('button',{name:'Done',exact:true}).tap();
    assert.equal(await bytes(page),'','old waiting tickets must not print on enabling/connecting');
  }
  let newer=await(await context.request.post(app.base+'/rairock/api/orders',{data:{clientId:'station-new-auto-print',deferredPayment:true,items:[{menuItemId:food.id,qty:1},{menuItemId:drink.id,qty:1}]}})).json();
  await expect.poll(()=>bytes(kitchen)).toContain('KITCHEN ORDER');await expect.poll(()=>bytes(barista)).toContain('BARISTA ORDER');
  const foodBytes=await bytes(kitchen);assert(!foodBytes.includes('Existing revised note'));assert(!(await bytes(barista)).includes('Existing revised note'));
  const changed=await context.request.patch(app.base+'/rairock/api/orders/'+newer.id,{data:{items:newer.items.map(i=>({id:i.id,menuItemId:i.menu_item_id,qty:i.qty,note:i.prep_station==='barista'?'Fresh drink edit':i.note}))}});assert(changed.ok(),await changed.text());
  await expect.poll(()=>bytes(barista)).toContain('Fresh drink edit');assert.equal(await bytes(kitchen),foodBytes,'a drink edit cannot reprint a food ticket');
  await barista.getByRole('button',{name:/^Printer/}).tap();await barista.getByLabel('Print every new order as it arrives').uncheck();await barista.getByRole('dialog').getByRole('button',{name:'Done',exact:true}).tap();
  await barista.reload();await barista.getByRole('button',{name:'Tap to start barista display'}).tap();await barista.getByRole('button',{name:/^Printer/}).tap();
  await expect(barista.getByLabel('Print every new order as it arrives')).not.toBeChecked();assert.equal(await bytes(barista),'');
},true));

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { chromium, webkit, expect } from '@playwright/test';
import { launch } from './support/server.mjs';

const executablePath=process.env.PLAYWRIGHT_EXECUTABLE_PATH||['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe','C:/Program Files/Google/Chrome/Application/chrome.exe'].find(p=>fs.existsSync(p));
async function fixture(run){const app=await launch();let browser;try{
  const engine=process.env.KITCHEN_BROWSER==='webkit'?webkit:chromium;
  browser=await engine.launch({headless:true,...(engine===chromium&&executablePath?{executablePath}:{})});
  const context=await browser.newContext({hasTouch:true,isMobile:true,deviceScaleFactor:1,viewport:{width:1280,height:800},serviceWorkers:'block'});
  await context.request.post(app.base+'/rairock/api/login',{data:{role:'admin',secret:'test-password'}});
  const food=[];
  for(const name of ['Kitchen audit fish','Kitchen audit platter'])food.push(await(await context.request.post(app.base+'/rairock/api/menu/requests',{data:{name,category:'Seafood',priceCents:10000,sendsToKitchen:true}})).json());
  const order=await(await context.request.post(app.base+'/rairock/api/orders',{data:{clientId:'kitchen-browser',deferredPayment:true,table:{tableId:1,guests:2,seatedAt:new Date().toISOString()},items:food.map((i,n)=>({menuItemId:i.id,qty:n+1,note:n?'Sauce separately':'No onions'}))}})).json();
  const page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.goto(app.base+'/rairock/kitchen');await page.getByRole('button',{name:'Tap to start kitchen display'}).tap();
  await expect(page.locator('.ticket')).toHaveCount(1);await run({app,context,page,order});assert.deepEqual(errors,[]);
}finally{await browser?.close();await app.close();}}
async function shot(page,name){if(!process.env.RAIROCK_SCREENSHOT_DIR)return;fs.mkdirSync(process.env.RAIROCK_SCREENSHOT_DIR,{recursive:true});await page.screenshot({path:path.join(process.env.RAIROCK_SCREENSHOT_DIR,name+'.png')});}

test('kitchen tablet: Start all remains available, ready lines persist after reload, and Done explicitly closes',{timeout:90000},async()=>fixture(async({app,context,page})=>{
  const pos=await context.newPage();await pos.goto(app.base+'/rairock/pos');await pos.locator('.fm-table').first().waitFor();
  const ticket=page.locator('.ticket'),items=ticket.locator('.ticket-item');
  await expect(ticket.getByRole('button',{name:'Done',exact:true})).toBeDisabled();
  await items.first().tap();await expect(items.first()).toContainText('Cooking');
  await expect(ticket.getByRole('button',{name:'Start all',exact:true})).toBeEnabled();
  await ticket.getByRole('button',{name:'Start all',exact:true}).tap();await expect(ticket.locator('.ticket-item.cooking')).toHaveCount(2);
  await items.first().tap();await expect(items.first()).toContainText('Ready');
  await items.first().tap();await expect(items.first()).toContainText('Waiting');
  await ticket.getByRole('button',{name:'Start all',exact:true}).tap();
  for(const item of await items.all()){await item.tap();await expect(item).toContainText('Ready');}
  await expect(ticket).toHaveCount(1);await expect(ticket.locator('.ticket-actions')).toContainText('press Done');
  await expect(pos.locator('.pickup')).toHaveCount(0);
  await page.reload();await page.getByRole('button',{name:'Tap to start kitchen display'}).tap();
  await expect(ticket.locator('.ticket-item.ready')).toHaveCount(2);await expect(ticket).toContainText('No onions');
  for(const [width,height] of [[600,960],[800,500],[768,1024],[1024,600],[1366,1024]]){
    await page.setViewportSize({width,height});
    for(const name of ['Start all','Done'])await expect(ticket.getByRole('button',{name,exact:true})).toBeInViewport({ratio:.99});
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1&&document.documentElement.scrollHeight<=innerHeight+1));
    await shot(page,`kitchen-ready-awaiting-done-${width}x${height}`);
  }
  await ticket.getByRole('button',{name:'Done',exact:true}).tap();await expect(ticket).toHaveCount(0);
  await expect(pos.locator('.pickup')).toContainText('Kitchen audit fish');await expect(pos.locator('.pickup')).toContainText('Kitchen audit platter');
  assert.equal((await(await context.request.get(app.base+'/rairock/api/admin/day')).json()).summary.order_count,0);
  assert.equal((await(await context.request.get(app.base+'/rairock/api/pos/unpaid')).json()).length,1);
}));

test('kitchen tablet: repeat taps stay single, stale updates show a retryable error, offline controls lock',{timeout:90000},async()=>fixture(async({app,context,page,order})=>{
  const itemPath=`**/api/orders/${order.id}/items/${order.items[0].id}/kitchen`;
  let release,requests=0;const gate=new Promise(resolve=>{release=resolve;});
  await page.route(itemPath,async route=>{requests++;await gate;await route.continue();});
  const ticket=page.locator('.ticket'),item=ticket.locator('.ticket-item').first();
  try{
    await item.evaluate(el=>{el.click();el.click();el.click();});await expect(item).toBeDisabled();await expect.poll(()=>requests).toBe(1);
  }finally{release();}
  await expect(item).toContainText('Cooking');await expect(item).toBeEnabled();assert.equal(requests,1);await page.unroute(itemPath);
  await page.route(itemPath,async route=>{const body=route.request().postDataJSON();await route.continue({postData:JSON.stringify({...body,expectedVersion:0,expectedStationVersion:0})});});
  await item.tap();await expect(ticket.getByRole('alert')).toContainText('This ticket changed');await expect(item).toContainText('Cooking');
  await page.unroute(itemPath);await item.tap();await expect(item).toContainText('Ready');await expect(ticket.getByRole('alert')).toHaveCount(0);
  await context.setOffline(true);await expect(page.locator('.offline-banner')).toBeVisible();
  await expect(ticket.getByRole('button',{name:'Start all',exact:true})).toBeDisabled();await expect(ticket.getByRole('button',{name:'Done',exact:true})).toBeDisabled();
  await context.setOffline(false);await expect(page.locator('.offline-banner')).toHaveCount(0,{timeout:15000});
  await expect(ticket.getByRole('button',{name:'Start all',exact:true})).toBeEnabled();
  await ticket.getByRole('button',{name:'Start all',exact:true}).tap();
  await expect(ticket.locator('.ticket-item.ready')).toHaveCount(1);await expect(ticket.locator('.ticket-item.cooking')).toHaveCount(1);
  await ticket.getByRole('button',{name:'Done',exact:true}).tap();await expect(ticket).toHaveCount(0);
  assert.equal((await(await context.request.get(app.base+'/rairock/api/pos/unpaid')).json())[0].kitchen_status,'ready');
}));

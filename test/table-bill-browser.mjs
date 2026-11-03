import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { chromium,webkit,expect } from '@playwright/test';
import { launch } from './support/server.mjs';

const executablePath=process.env.PLAYWRIGHT_EXECUTABLE_PATH||['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe','C:/Program Files/Google/Chrome/Application/chrome.exe'].find(p=>fs.existsSync(p));
async function fixture(run){const app=await launch();let browser;try{
  const engine=process.env.TABLET_BROWSER==='webkit'?webkit:chromium;
  browser=await engine.launch({headless:true,...(engine===chromium&&executablePath?{executablePath}:{})});
  const context=await browser.newContext({hasTouch:true,isMobile:true,viewport:{width:800,height:1280},serviceWorkers:'block'});
  await context.request.post(app.base+'/rairock/api/login',{data:{role:'admin',secret:'test-password'}});
  const page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.addInitScript(()=>{window.prints=0;window.print=()=>{window.prints++;};localStorage.setItem('5way.rairock.printerMode','browser');});
  const meal=await(await context.request.post(app.base+'/rairock/api/menu/requests',{data:{name:'Bill out fish',category:'Seafood',priceCents:10000,sendsToKitchen:true}})).json();
  const seat=new Date().toISOString();
  for(const id of ['first','second']){const r=await context.request.post(app.base+'/rairock/api/orders',{data:{clientId:'bill-ui-'+id,deferredPayment:true,table:{tableId:1,guests:5,seatedAt:seat},items:[{menuItemId:meal.id,qty:1,note:id==='first'?'No onions':''}]}});assert(r.ok(),await r.text());}
  await page.goto(app.base+'/rairock/pos');await page.getByRole('button',{name:/^Table 1, .*occupied/}).tap();
  await expect(page.getByRole('dialog',{name:'Bill out · Table 1',exact:true})).toBeVisible();
  await run({app,page,context});assert.deepEqual(errors,[]);
}finally{await browser?.close();await app.close();}}

test('occupied table opens a tablet bill with notes, discount, cash shortcuts and one Pay & print action',{timeout:90000},async()=>fixture(async({page,context,app})=>{
  const dialog=page.getByRole('dialog',{name:'Bill out · Table 1',exact:true});
  await expect(dialog).toContainText('No onions');await expect(dialog.locator('.bill-grand').last()).toHaveText('₱200.00');
  await expect(dialog.getByRole('button',{name:'Pay & print receipt',exact:true})).toBeDisabled();
  await expect(dialog.getByRole('group',{name:'Bill cash keypad',exact:true})).toBeVisible();
  await expect(dialog.getByLabel('Cash received',{exact:true})).toHaveAttribute('inputmode','none');
  const keypad=dialog.getByRole('group',{name:'Bill cash keypad',exact:true});
  for(const key of ['2','0','0'])await keypad.getByRole('button',{name:key,exact:true}).tap();
  await expect(dialog.getByLabel('Cash received',{exact:true})).toHaveValue('200');
  await keypad.getByRole('button',{name:'Clear',exact:true}).tap();
  for(const [width,height] of [[600,960],[768,1024],[800,500],[1024,600],[1280,800]]){
    await page.setViewportSize({width,height});
    const dimensions=await dialog.evaluate(el=>({left:el.getBoundingClientRect().left,right:el.getBoundingClientRect().right,width:innerWidth,scroll:el.scrollWidth,client:el.clientWidth}));
    assert(dimensions.left>=0&&dimensions.right<=dimensions.width+1&&dimensions.scroll<=dimensions.client+1,JSON.stringify(dimensions));
    await dialog.getByRole('button',{name:'Pay & print receipt',exact:true}).scrollIntoViewIfNeeded();await expect(dialog.getByRole('button',{name:'Pay & print receipt',exact:true})).toBeInViewport({ratio:1});
    if(process.env.RAIROCK_SCREENSHOT_DIR){fs.mkdirSync(process.env.RAIROCK_SCREENSHOT_DIR,{recursive:true});await page.screenshot({path:path.join(process.env.RAIROCK_SCREENSHOT_DIR,`table-bill-${width}x${height}.png`)});}
  }
  await dialog.getByRole('button',{name:'Print bill',exact:true}).tap();await expect.poll(()=>page.evaluate(()=>window.prints)).toBe(1);
  await expect(page.locator('.print-receipt')).toContainText('BILL - UNPAID');
  assert.equal((await(await context.request.get(app.base+'/rairock/api/admin/day')).json()).summary.order_count,0,'printing a bill never takes payment');
  await dialog.getByRole('button',{name:'Discount (Senior / PWD)',exact:true}).tap();
  const discount=page.getByRole('dialog',{name:'Discount',exact:true});
  await discount.getByLabel('Discount type').selectOption('shared');await discount.getByLabel('Senior diners with ID').fill('2');
  await discount.getByLabel('Discount quantity for Bill out fish, line 2').selectOption('0');
  await discount.getByRole('button',{name:'Apply discount',exact:true}).tap();await expect(dialog.locator('.bill-grand').last()).toHaveText('₱192.00');
  await dialog.getByRole('button',{name:'Tablet keypad',exact:true}).tap();
  await expect(dialog.getByLabel('Cash received',{exact:true})).toHaveAttribute('inputmode','decimal');
  await dialog.getByLabel('Cash received',{exact:true}).fill('200');await dialog.getByLabel('Cash received',{exact:true}).press('Enter');
  await dialog.getByRole('button',{name:'App keypad',exact:true}).tap();
  await expect(keypad).toBeVisible();
  await expect(dialog.getByLabel('Cash received',{exact:true})).toHaveValue('200');
  assert.equal(await page.evaluate(()=>document.activeElement?.id==='bill-cash'),false);
  assert.equal((await(await context.request.get(app.base+'/rairock/api/admin/day')).json()).summary.order_count,0,'Enter dismisses the keyboard and never pays');
  await expect(dialog.locator('.bill-change')).toContainText('₱8.00');
  let posts=0;page.on('request',r=>{if(r.url().endsWith('/pay-bill')&&r.method()==='POST')posts++;});
  await dialog.getByRole('button',{name:'Pay & print receipt',exact:true}).tap();
  await expect(dialog).toHaveCount(0);await expect.poll(()=>page.evaluate(()=>window.prints)).toBe(2);
  assert.equal(posts,1);await expect(page.getByRole('button',{name:/^Table 1, .*free$/})).toBeVisible();
  const report=await(await context.request.get(app.base+'/rairock/api/admin/day')).json();assert.equal(report.summary.order_count,2);assert.equal(report.orders.reduce((s,o)=>s+o.total_cents,0),19200);
}));

test('lost table-payment response is saved on the tablet and resent without another charge',{timeout:90000},async()=>fixture(async({page,context,app})=>{
  const dialog=page.getByRole('dialog',{name:'Bill out · Table 1',exact:true});await dialog.getByRole('button',{name:'Exact',exact:true}).tap();
  await page.route('**/api/tables/1/pay-bill',async route=>{await route.fetch();await route.abort('failed');});
  await dialog.getByRole('button',{name:'Pay & print receipt',exact:true}).tap();
  // The server took it, but the till never heard back: it treats the payment as taken offline.
  await expect(dialog).toHaveCount(0);await expect(page.locator('.print-receipt')).toContainText('PAID - SAVED OFFLINE');
  assert.equal((await(await context.request.get(app.base+'/rairock/api/admin/day')).json()).summary.order_count,2);
  await expect(page.getByRole('button',{name:'Check saved payment for Table 1',exact:true})).toBeVisible();
  await page.unroute('**/api/tables/1/pay-bill');await page.reload();
  // After a reload the saved payment sends by itself and returns the payment already taken.
  await expect(page.getByRole('button',{name:/^Table 1, .*free$/})).toBeVisible({timeout:30000});
  await expect(page.getByRole('button',{name:'Check saved payment for Table 1',exact:true})).toHaveCount(0);
  assert.equal((await(await context.request.get(app.base+'/rairock/api/admin/day')).json()).summary.order_count,2);
  assert.equal(await page.evaluate(()=>Object.keys(localStorage).filter(k=>k.includes('tablePayment')).length),0);
}));

test('without a connection the table bills out from the saved copy and the payment sends when the connection is back',{timeout:90000},async()=>fixture(async({page,context,app})=>{
  await page.getByRole('dialog',{name:'Bill out · Table 1',exact:true}).getByRole('button',{name:'Close',exact:true}).tap();
  await context.setOffline(true);
  await page.getByRole('button',{name:/^Table 1, .*occupied/}).tap();
  const dialog=page.getByRole('dialog',{name:'Bill out · Table 1',exact:true});
  await expect(dialog).toContainText('No connection: this is the bill saved on this tablet');
  await expect(dialog).toContainText('No onions');await expect(dialog.locator('.bill-grand').last()).toHaveText('₱200.00');
  await dialog.getByLabel('Cash received',{exact:true}).fill('500');
  await dialog.getByRole('button',{name:'Pay & print receipt',exact:true}).tap();
  await expect(dialog).toHaveCount(0);await expect.poll(()=>page.evaluate(()=>window.prints)).toBe(1);
  await expect(page.locator('.print-receipt')).toContainText('PAID - SAVED OFFLINE');await expect(page.locator('.print-receipt')).toContainText('₱300.00');
  // Still offline: the table waits with its saved payment, and opening it shows what was taken.
  await page.getByRole('button',{name:'Check saved payment for Table 1',exact:true}).tap();
  await expect(dialog).toContainText('without a connection');await expect(dialog.getByRole('button',{name:'Send saved payment now',exact:true})).toBeDisabled();
  await dialog.getByRole('button',{name:'Close',exact:true}).tap();
  await context.setOffline(false);
  await expect(page.getByRole('button',{name:/^Table 1, .*free$/})).toBeVisible({timeout:45000});
  const report=await(await context.request.get(app.base+'/rairock/api/admin/day')).json();
  assert.equal(report.summary.order_count,2);assert.equal(report.orders.reduce((s,o)=>s+o.total_cents,0),20000);
  assert.equal(report.orders.reduce((s,o)=>s+o.change_cents,0),30000);
  assert.equal(await page.evaluate(()=>Object.keys(localStorage).filter(k=>k.includes('tablePayment')).length),0);
}));

test('an offline payment for a bill that changed meanwhile is kept for review, never dropped',{timeout:90000},async()=>fixture(async({page,context,app})=>{
  await page.getByRole('dialog',{name:'Bill out · Table 1',exact:true}).getByRole('button',{name:'Close',exact:true}).tap();
  await context.setOffline(true);
  await page.getByRole('button',{name:/^Table 1, .*occupied/}).tap();
  const dialog=page.getByRole('dialog',{name:'Bill out · Table 1',exact:true});
  await dialog.getByRole('button',{name:'Exact',exact:true}).tap();await dialog.getByRole('button',{name:'Pay & print receipt',exact:true}).tap();
  await expect(dialog).toHaveCount(0);
  // Another till adds a round to the table before this one reconnects.
  const owner=await app.login('admin'),meal=(await app.request('/api/admin/menu',owner)).data.find(i=>i.name==='Bill out fish');
  assert.equal((await app.request('/api/orders',owner,{clientId:'bill-ui-third',deferredPayment:true,table:{tableId:1,guests:5,seatedAt:new Date().toISOString()},items:[{menuItemId:meal.id,qty:1}]})).status,201);
  await context.setOffline(false);
  await expect(page.getByText('Table 1: the payment taken offline was not accepted',{exact:false})).toBeVisible({timeout:45000});
  assert.equal((await(await context.request.get(app.base+'/rairock/api/admin/day')).json()).summary.order_count,0);
  await page.getByRole('button',{name:'Check saved payment for Table 1',exact:true}).tap();
  await expect(dialog.getByRole('alert')).toContainText('That cash is already in the drawer');
  await expect(dialog.getByRole('button',{name:'Send saved payment now',exact:true})).toBeDisabled();
  await dialog.getByRole('button',{name:'Discard saved payment · reload bill',exact:true}).tap();
  await expect(dialog.locator('.bill-grand').last()).toHaveText('₱300.00');
  await expect(dialog.getByRole('button',{name:'Pay & print receipt',exact:true})).toBeVisible();
  assert.equal(await page.evaluate(()=>Object.keys(localStorage).filter(k=>k.includes('tablePayment')).length),0);
}));

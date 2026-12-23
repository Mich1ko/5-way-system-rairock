import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { chromium, expect } from '@playwright/test';
import { launch } from './support/server.mjs';

const executablePath=process.env.PLAYWRIGHT_EXECUTABLE_PATH||['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe','C:/Program Files/Google/Chrome/Application/chrome.exe'].find(p=>fs.existsSync(p));
async function shot(page,name){if(process.env.RAIROCK_SCREENSHOT_DIR){fs.mkdirSync(process.env.RAIROCK_SCREENSHOT_DIR,{recursive:true});await page.screenshot({path:path.join(process.env.RAIROCK_SCREENSHOT_DIR,name+'.png')});}}
async function fixture(run){const app=await launch();let browser;try{browser=await chromium.launch({headless:true,...(executablePath?{executablePath}:{})});const context=await browser.newContext({viewport:{width:1280,height:800},serviceWorkers:'block'});await context.request.post(app.base+'/rairock/api/login',{data:{role:'admin',secret:'test-password'}});const page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));await run({app,context,page});assert.deepEqual(errors,[]);}finally{await browser?.close();await app.close();}}

test('three steps send dine-in notes unpaid, then bill out later with excluded food at full price',{timeout:90000},async()=>fixture(async({app,context,page})=>{
  const add=async(name,price)=>context.request.post(app.base+'/rairock/api/menu/requests',{data:{name,category:'Seafood',priceCents:price,sendsToKitchen:true}});
  await add('Sharing platter',50000);await add('Separate meal',20000);
  await page.goto(app.base+'/rairock/pos');
  await expect(page.getByRole('navigation',{name:'Order steps'}).getByRole('button')).toHaveCount(3);
  await page.getByRole('button',{name:/^Table 1, .*free$/}).click();await page.getByRole('button',{name:'Yes, Table 1',exact:true}).click();
  for(let n=0;n<3;n++)await page.getByRole('button',{name:'One more guest',exact:true}).click();
  await page.getByRole('searchbox',{name:'Search the menu'}).fill('Sharing platter');
  await page.getByRole('button',{name:/^Sharing platter,/}).click();await page.getByRole('button',{name:/^Sharing platter,/}).click();
  await page.getByRole('button',{name:'Add note for Sharing platter',exact:true}).click();
  await page.getByLabel('Preparation note (optional)').fill('No onions; sauce on the side');
  await page.getByRole('button',{name:'Save note',exact:true}).click();
  await expect(page.locator('.cart-lines')).toContainText('No onions; sauce on the side');
  await page.getByRole('searchbox',{name:'Search the menu'}).fill('Separate meal');await page.getByRole('button',{name:/^Separate meal,/}).click();
  await page.getByRole('button',{name:/Next: Send order/}).click();
  const lock=page.getByRole('dialog',{name:'Are you sure you want to lock this in?',exact:true});
  await expect(lock).toContainText('No onions; sauce on the side');
  // Quantities can still change in the confirmation, and the total follows.
  const before=await lock.locator('.grand').last().textContent();
  await lock.getByRole('button',{name:'One more Separate meal',exact:true}).click();await expect(lock.locator('.grand').last()).not.toHaveText(before);
  await lock.getByRole('button',{name:'One less Separate meal',exact:true}).click();await expect(lock.locator('.grand').last()).toHaveText(before);
  await shot(page,'dine-in-send-review');
  await lock.getByRole('button',{name:/^Yes, send to /}).click();
  await expect(page.locator('.seats-view')).toBeVisible();
  const report=async()=> (await context.request.get(app.base+'/rairock/api/admin/day')).json();
  assert.equal((await report()).summary.order_count,0);
  const tickets=await (await context.request.get(app.base+'/rairock/api/kitchen/tickets')).json();
  assert.equal(tickets.length,1);assert.equal(tickets[0].status,'open');assert.equal(tickets[0].items[0].note,'No onions; sauce on the side');
  await shot(page,'three-step-sent-order');
  await page.reload();
  await page.getByRole('button',{name:/^Table 1, .*occupied/}).click();
  await expect(page.getByRole('dialog',{name:/^Bill out.*Table 1$/})).toBeVisible();
  await page.getByRole('button',{name:'Discount (Senior / PWD)',exact:true}).click();
  await expect(page.getByRole('dialog',{name:'Discount',exact:true})).toBeVisible();
  await page.getByRole('button',{name:'10%',exact:true}).click();await expect(page.getByLabel('Amount / percent')).toHaveValue('10');
  await page.getByLabel('Discount type',{exact:true}).selectOption('shared');
  await expect(page.getByLabel('Amount / percent')).toHaveValue('20');
  await page.getByLabel('People sharing selected food').fill('5');await page.getByLabel('Senior diners with ID').fill('2');
  await page.getByRole('combobox',{name:'Discount quantity for Separate meal, line 2'}).selectOption('0');
  await expect(page.locator('.discount-preview')).toContainText('₱80.00');
  await shot(page,'shared-discount-excluded-meal');
  await page.getByRole('button',{name:'Apply discount',exact:true}).click();
  await expect(page.locator('.bill-grand').last()).toContainText('1,120.00');
  await page.getByRole('button',{name:'Exact',exact:true}).click();await page.getByRole('button',{name:'Pay & print receipt',exact:true}).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  const paid=(await report()).orders;assert.equal(paid.length,1);assert.equal(paid[0].receipt_no,1001);assert.equal(paid[0].total_cents,112000);assert.equal(paid[0].items[1].discount_eligible_qty,0);
  await expect(page.locator('.print-receipt')).toContainText('No onions; sauce on the side');
}));

test('one-item notes split safely and direct takeout payment waits for online stock confirmation',{timeout:90000},async()=>fixture(async({app,context,page})=>{
  const item=await(await context.request.post(app.base+'/rairock/api/menu/requests',{data:{name:'Offline meal',category:'Seafood',priceCents:10000,sendsToKitchen:true}})).json();
  await page.goto(app.base+'/rairock/pos');await page.getByRole('button',{name:/Takeout.*no table/}).click();
  await page.getByRole('searchbox',{name:'Search the menu'}).fill('Offline meal');
  for(let n=0;n<3;n++)await page.getByRole('button',{name:/^Offline meal,/}).click();
  await page.getByRole('button',{name:'Add note for Offline meal',exact:true}).click();
  await page.getByRole('button',{name:'Mild',exact:true}).click();await page.getByRole('button',{name:'Extra spicy',exact:true}).click();await page.getByRole('button',{name:'No garlic',exact:true}).click();await expect(page.getByLabel('Preparation note (optional)')).toHaveValue('Extra spicy, No garlic');await page.getByRole('button',{name:'Extra spicy',exact:true}).click();await expect(page.getByLabel('Preparation note (optional)')).toHaveValue('No garlic');await page.getByLabel('Apply to just one of these 3 items').check();await page.getByRole('button',{name:'Save note',exact:true}).click();
  await expect(page.locator('.cart-line')).toHaveCount(2);
  await page.reload();await page.getByRole('button',{name:'Takeout - 3 items',exact:true}).click();
  await expect(page.locator('.cart-line').last()).toContainText('No garlic');
  await context.setOffline(true);
  await page.getByRole('button',{name:'Next: Pay & print',exact:true}).click();await page.getByRole('button',{name:'Yes, lock it in',exact:true}).click();
  await page.getByRole('button',{name:'Exact',exact:true}).click();await page.getByRole('button',{name:'Complete sale',exact:true}).click();
  await expect(page.getByRole('dialog',{name:'Checkout awaiting confirmation'})).toBeVisible();
  assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('5way.rairock.pending.cashier')??'[]').length),0);
  await context.setOffline(false);await page.getByRole('button',{name:'Check and finish checkout',exact:true}).click();await page.getByRole('button',{name:'No',exact:true}).click();
  await expect.poll(async()=> (await context.request.get(app.base+'/rairock/api/admin/day')).json().then(d=>d.summary.order_count)).toBe(1);
  await expect.poll(()=>page.evaluate(()=>JSON.parse(localStorage.getItem('5way.rairock.pending.cashier')??'[]').length)).toBe(0);
  const sale=(await(await context.request.get(app.base+'/rairock/api/admin/day')).json()).orders[0];
  assert.equal(sale.total_cents,30000);assert.equal(sale.items.filter(i=>i.note==='No garlic').length,1);assert.equal(sale.items.find(i=>i.note==='No garlic').qty,1);assert.equal(sale.items[0].menu_item_id,item.id);
}));

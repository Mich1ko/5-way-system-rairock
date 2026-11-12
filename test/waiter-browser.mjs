import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { chromium, expect } from '@playwright/test';
import { launch } from './support/server.mjs';

// The restaurant's tablets: one or two Waiter tablets take orders, the Kitchen tablet gets only food,
// and only the Cashier tablet bills out and takes payment. Each tablet signs in to its own screen.
const executablePath=process.env.PLAYWRIGHT_EXECUTABLE_PATH||['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe','C:/Program Files/Google/Chrome/Application/chrome.exe'].find(p=>fs.existsSync(p));
const SECRET={admin:'test-password',kitchen:'8765',pos:'5678',waiter:'5678'};
async function fixture(run){const app=await launch();let browser;try{
  browser=await chromium.launch({headless:true,...(executablePath?{executablePath}:{})});
  const errors=[];
  const tablet=async role=>{
    const context=await browser.newContext({hasTouch:true,isMobile:true,deviceScaleFactor:1,viewport:{width:1280,height:800},serviceWorkers:'block'});
    const login=await context.request.post(app.base+'/rairock/api/login',{data:{role,secret:SECRET[role]}});assert(login.ok(),await login.text());
    const page=await context.newPage();page.on('pageerror',e=>errors.push(`${role}: ${e.message}`));return {context,page};
  };
  const owner={...await tablet('admin'),base:app.base};
  const food=await(await owner.context.request.post(app.base+'/rairock/api/menu/requests',{data:{name:'Waiter grilled fish',category:'Seafood',priceCents:25000,sendsToKitchen:true}})).json();
  const beer=await(await owner.context.request.post(app.base+'/rairock/api/menu/requests',{data:{name:'Waiter test beer',category:'Beers',priceCents:9000,sendsToKitchen:true}})).json();
  const waiter=await tablet('waiter'),kitchen=await tablet('kitchen'),cashier=await tablet('pos');
  await kitchen.page.goto(app.base+'/rairock/kitchen');await kitchen.page.getByRole('button',{name:'Tap to start kitchen display'}).tap();
  await run({app,owner,waiter:waiter.page,kitchen:kitchen.page,cashier:cashier.page,food,beer});
  assert.deepEqual(errors,[]);
}finally{await browser?.close();await app.close();}}
async function shot(page,name){if(!process.env.RAIROCK_SCREENSHOT_DIR)return;fs.mkdirSync(process.env.RAIROCK_SCREENSHOT_DIR,{recursive:true});await page.screenshot({path:path.join(process.env.RAIROCK_SCREENSHOT_DIR,name+'.png')});}
const add=async(page,item)=>{await page.getByRole('searchbox',{name:'Search the menu'}).fill(item.name);await page.getByRole('button',{name:new RegExp('^'+item.name+',')}).tap();};
const day=async owner=>(await(await owner.context.request.get(owner.base+'/rairock/api/admin/day')).json()).summary;

test('waiter sends a table order: only the food reaches the kitchen, and only the cashier bills the table out',{timeout:120000},async()=>fixture(async({app,owner,waiter,kitchen,cashier,food,beer})=>{
  await waiter.goto(app.base+'/rairock/waiter');
  await expect(waiter.locator('.station-name')).toHaveText('Waiter');
  await expect(waiter.getByRole('button',{name:'Receipts',exact:true})).toHaveCount(0);
  await expect(waiter.getByRole('button',{name:'Today',exact:true})).toHaveCount(0);
  await waiter.getByRole('button',{name:/^Table 1, .*free$/}).tap();await waiter.getByRole('button',{name:'Yes, Table 1',exact:true}).tap();
  await add(waiter,food);await add(waiter,beer);
  await expect(waiter.getByRole('button',{name:'Discount',exact:true})).toHaveCount(0);
  await waiter.getByRole('button',{name:'Next: Send order',exact:true}).tap();await waiter.getByRole('button',{name:'Yes, send to Table 1',exact:true}).tap();
  await expect(waiter.locator('.seats-view')).toBeVisible();await expect(waiter.getByRole('status').first()).toContainText('Order sent to the kitchen');
  await shot(waiter,'waiter-tables');

  // Kitchen: food only, never the beer.
  await expect(kitchen.locator('.ticket')).toHaveCount(1);await expect(kitchen.locator('.ticket')).toContainText(food.name);await expect(kitchen.locator('.ticket')).not.toContainText(beer.name);
  await expect(kitchen.locator('.topbar')).toContainText('Kitchen');

  // The waiter can add to an occupied table but cannot bill it out.
  await waiter.getByRole('button',{name:/^Table 1, .*occupied/}).tap();
  const addOn=waiter.getByRole('dialog',{name:'Add on to Table 1?',exact:true});
  await expect(addOn).toBeVisible();await expect(addOn).toContainText('Bill so far');
  await expect(waiter.getByRole('button',{name:/Bill out/})).toHaveCount(0);
  await expect(waiter.getByRole('button',{name:/^Unpaid orders/})).toHaveCount(0);
  await expect(waiter.getByLabel('Cash received',{exact:true})).toHaveCount(0);
  await shot(waiter,'waiter-add-on');
  // A late guest's drink goes on the same table bill as a second receipt.
  await addOn.getByRole('button',{name:'Yes, add on to Table 1',exact:true}).tap();
  await add(waiter,beer);
  await waiter.getByRole('button',{name:'Next: Send order',exact:true}).tap();await waiter.getByRole('button',{name:'Yes, send to Table 1',exact:true}).tap();
  await expect(waiter.locator('.seats-view')).toBeVisible();

  // Kitchen finishes: the waiter is told to collect the food.
  await kitchen.getByRole('button',{name:'Start all',exact:true}).tap();await kitchen.getByRole('button',{name:'Done',exact:true}).tap();await expect(kitchen.locator('.ticket')).toHaveCount(0);
  await expect(waiter.locator('.pickup')).toContainText('Kitchen');await expect(waiter.locator('.pickup')).toContainText(food.name);await expect(waiter.locator('.pickup')).not.toContainText(beer.name);
  await waiter.getByRole('button',{name:'Picked up',exact:true}).tap();await expect(waiter.locator('.pickup')).toHaveCount(0);

  // Not a sale until the cashier takes payment at bill out.
  assert.equal((await day(owner)).order_count,0);
  await cashier.goto(app.base+'/rairock/pos');
  await expect(cashier.locator('.pickup')).toContainText(food.name);
  await cashier.getByRole('button',{name:/^Table 1, .*occupied/}).tap();
  await expect(cashier.getByRole('dialog')).toContainText(beer.name);
  await cashier.getByRole('button',{name:'Exact',exact:true}).tap();await cashier.getByRole('button',{name:'Pay & print receipt',exact:true}).tap();
  // One bill out pays the first order and the add-on together.
  await expect.poll(async()=>(await day(owner)).order_count).toBe(2);
  await expect(waiter.getByRole('button',{name:/^Table 1, .*free$/})).toBeVisible({timeout:15000});
}));

test('waiter takeout is sent unpaid and paid at the cashier; old Barista links open the waiter tablet',{timeout:120000},async()=>fixture(async({app,owner,waiter,cashier,kitchen,food,beer})=>{
  await waiter.goto(app.base+'/rairock/barista');await expect(waiter).toHaveURL(/\/rairock\/waiter$/);
  await waiter.getByRole('button',{name:'Takeout · no table',exact:true}).tap();
  await add(waiter,food);await add(waiter,beer);
  await expect(waiter.getByRole('button',{name:'Next: Pay & print',exact:true})).toHaveCount(0);
  await waiter.locator('.flow-steps').getByRole('button',{name:/Send/}).tap();
  await waiter.getByRole('button',{name:'Yes, send takeout order',exact:true}).tap();
  await expect(waiter.locator('.seats-view')).toBeVisible();await expect(waiter.getByRole('status').first()).toContainText('pays at the cashier');
  await expect(waiter.getByLabel('Cash received',{exact:true})).toHaveCount(0);
  await expect(kitchen.locator('.ticket')).toContainText('Takeout');await expect(kitchen.locator('.ticket')).not.toContainText(beer.name);
  assert.equal((await day(owner)).order_count,0);

  await cashier.goto(app.base+'/rairock/pos');
  await cashier.getByRole('button',{name:'Unpaid orders (1)',exact:true}).tap();await cashier.getByRole('button',{name:/^Pay O-\d+ - Takeout/}).tap();
  await cashier.getByRole('button',{name:'Pay & print',exact:true}).tap();
  await cashier.getByRole('button',{name:'Exact',exact:true}).tap();await cashier.getByRole('button',{name:'Complete sale',exact:true}).tap();
  await expect.poll(async()=>(await day(owner)).order_count).toBe(1);
}));

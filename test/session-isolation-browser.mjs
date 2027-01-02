import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { chromium, expect } from '@playwright/test';
import { launch } from './support/server.mjs';
const executablePath=process.env.PLAYWRIGHT_EXECUTABLE_PATH ?? ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe','C:/Program Files/Google/Chrome/Application/chrome.exe'].find(p=>fs.existsSync(p));

test('POS sends an order and Kitchen acts without either tab returning to login',{timeout:60000},async()=>{
  const app=await launch();let browser;
  try{
    browser=await chromium.launch({headless:true,...(executablePath?{executablePath}:{})});
    const context=await browser.newContext({serviceWorkers:'block'}),kitchen=await context.newPage(),pos=await context.newPage();
    const errors=[];kitchen.on('pageerror',e=>errors.push(e.message));pos.on('pageerror',e=>errors.push(e.message));
    await kitchen.goto(app.base+'/rairock/login?role=kitchen');await kitchen.getByLabel('PIN',{exact:true}).fill('8765');await kitchen.getByRole('button',{name:'Open',exact:true}).click();
    await kitchen.getByRole('button',{name:'Tap to start kitchen display'}).click();
    await pos.goto(app.base+'/rairock/login?role=pos');await pos.getByLabel('PIN',{exact:true}).fill('5678');await pos.getByRole('button',{name:'Open',exact:true}).click();
    await pos.getByRole('button',{name:/Takeout.*no table/}).click();
    // Use the tab's own fetch so the real browser jar and referer are exercised.
    const order=await pos.evaluate(async()=>{
      const menu=await(await fetch('/rairock/api/menu')).json();const item=menu.items.find(m=>m.sends_to_kitchen&&m.pricing_mode==='fixed');
      const response=await fetch('/rairock/api/orders',{method:'POST',headers:{'Content-Type':'application/json','X-Rairock-Screen':'pos'},body:JSON.stringify({clientId:'same-browser-order',deferredPayment:true,items:[{menuItemId:item.id,qty:1}]})});
      if(!response.ok)throw new Error('POS send failed: '+response.status);return response.json();
    });
    await expect(kitchen.locator('.ticket')).toContainText('#'+order.receipt_label);
    await kitchen.getByRole('button',{name:'Start all',exact:true}).click();await expect(kitchen.locator('.ticket-state')).toContainText('Preparing');
    await kitchen.getByRole('button',{name:'Done',exact:true}).click();await expect(kitchen.locator('.ticket')).toHaveCount(0);
    await kitchen.reload();await expect(kitchen).toHaveURL(/\/rairock\/kitchen$/);
    await pos.reload();await expect(pos).toHaveURL(/\/rairock\/pos$/);
    // A permission failure stays on the page; it does not masquerade as logout.
    assert.equal(await kitchen.evaluate(async()=> (await fetch('/rairock/api/admin/inventory',{headers:{'X-Rairock-Screen':'kitchen'}})).status),403);
    assert.deepEqual(errors,[]);
  }finally{await browser?.close();await app.close();}
});

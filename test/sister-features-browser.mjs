import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { chromium, expect } from '@playwright/test';
import { launch } from './support/server.mjs';

// The screens of the features shared with Café Ambiente, used the way the staff and the owner would.
const executablePath=process.env.PLAYWRIGHT_EXECUTABLE_PATH||['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe','C:/Program Files/Google/Chrome/Application/chrome.exe'].find(p=>fs.existsSync(p));
const SECRET={admin:'test-password',kitchen:'8765',pos:'5678',waiter:'5678',inventory:'5678'};
async function fixture(run){const app=await launch();let browser;try{
  browser=await chromium.launch({headless:true,...(executablePath?{executablePath}:{})});
  const errors=[];
  const open=async(role,secret=SECRET[role])=>{
    const context=await browser.newContext({viewport:{width:1280,height:800},serviceWorkers:'block'});
    const login=await context.request.post(app.base+'/rairock/api/login',{data:{role,secret}});assert(login.ok(),await login.text());
    const page=await context.newPage();page.on('pageerror',e=>errors.push(`${role}: ${e.message}`));await page.goto(`${app.base}/rairock/${role}`);
    const send=async(url,data)=>{const r=await context.request.post(app.base+'/rairock'+url,{data});assert(r.ok(),`${url}: ${await r.text()}`);return r.json();};
    return {page,send,context};
  };
  const owner=await open('admin');
  const meal=await owner.send('/api/menu/requests',{name:'Sister test fish',category:'Seafood',priceCents:20000,sendsToKitchen:true});
  await run({app,open,owner,meal});
  assert.deepEqual(errors,[]);
}finally{await browser?.close();await app.close();}}
async function shot(page,name){if(!process.env.RAIROCK_SCREENSHOT_DIR)return;fs.mkdirSync(process.env.RAIROCK_SCREENSHOT_DIR,{recursive:true});await page.screenshot({path:path.join(process.env.RAIROCK_SCREENSHOT_DIR,name+'.png')});}
const add=async(page,item)=>{await page.getByRole('searchbox',{name:'Search the menu'}).fill(item.name);await page.getByRole('button',{name:new RegExp('^'+item.name+',')}).click();};
const order=(send,id,tableId,meal)=>send('/api/orders',{clientId:id,deferredPayment:true,table:{tableId,guests:2,seatedAt:new Date().toISOString()},items:[{menuItemId:meal.id,qty:1}]});
const more=async(page,label)=>{await page.getByRole('button',{name:/^More/}).click();await page.getByRole('button',{name:label,exact:true}).click();};

test('till: takeout tab, waiter move request, joined tables, shifts and past receipts',{timeout:120000},async()=>fixture(async({open,meal})=>{
  const till=await open('pos'),waiter=await open('waiter'),{page}=till;
  // A takeout tab goes to the kitchen now and is paid at pickup.
  await page.getByRole('button',{name:/^Takeout tab/}).click();
  await page.getByLabel('Customer’s name (optional)').fill('Maria');await page.getByRole('button',{name:'Start takeout order'}).click();
  await add(page,meal);await expect(page.locator('.order-for')).toContainText('Takeout · Maria');await expect(page.locator('.order-for .guests')).toHaveCount(0);
  await page.getByRole('button',{name:'Next: Send order'}).click();await page.getByRole('button',{name:'Yes, send to Takeout · Maria'}).click();
  const tab=page.locator('.takeout-tabs').getByRole('button',{name:/Maria/});await expect(tab).toBeVisible();await shot(page,'till-takeout-tab');
  await tab.click();await expect(page.getByRole('dialog',{name:/Bill out · Takeout · Maria/})).toBeVisible();await page.keyboard.press('Escape');

  // The waiter asks to move Table 1; the cashier approves it from Requests.
  await order(till.send,'browser-move',1,meal);
  await waiter.page.getByRole('button',{name:/^Table 1, .*occupied/}).click();
  await waiter.page.getByRole('button',{name:'Move or join tables'}).click();
  await waiter.page.getByLabel('Move this party to').selectOption('2');await waiter.page.getByRole('button',{name:'Ask to move'}).click();
  await expect(waiter.page.locator('.seats-view')).toContainText('Asked the cashier to move Table 1 to Table 2');
  await page.locator('.views').getByRole('button',{name:/^Requests/}).click();
  await expect(page.locator('.request-card')).toContainText('Table 1 → Table 2');await shot(page,'till-requests');
  await page.getByRole('button',{name:'Approve',exact:true}).click();await expect(page.locator('.requests-view')).toContainText('No waiter requests');

  // Two joined tables open as one bill.
  await order(till.send,'browser-join',3,meal);
  await page.getByRole('button',{name:'Tables',exact:true}).click();
  await page.getByRole('button',{name:/^Table 3, .*occupied/}).click();await page.getByRole('button',{name:'Move / join tables'}).click();
  const party=page.getByRole('dialog',{name:'Move or join · Table 3'});await party.locator('.join-picks').getByRole('button',{name:'Table 2',exact:true}).click();await shot(page,'till-join');
  await party.getByRole('button',{name:'Join 2 tables'}).click();
  await page.getByRole('button',{name:/^Table 3, .*occupied/}).click();
  const bill=page.getByRole('dialog',{name:'Bill out · Table 2 + Table 3'});await expect(bill).toContainText('₱400.00');await page.keyboard.press('Escape');

  // Today: the shift ends and the next starts at zero.
  await till.send('/api/orders',{clientId:'browser-paid',items:[{menuItemId:meal.id,qty:1}],cashTenderedCents:20000});
  await page.getByRole('button',{name:'Today',exact:true}).click();await expect(page.locator('.today')).toContainText('₱200.00');await shot(page,'till-today');
  await page.getByRole('button',{name:/^End/}).first().click();await page.getByRole('dialog').getByRole('button',{name:/End/}).last().click();
  await expect(page.locator('.toast')).toContainText('shift ended');
  await page.getByRole('button',{name:'Receipts',exact:true}).click();await expect(page.locator('.receipt-card')).toHaveCount(1);
  await page.getByLabel('Receipts day').fill('2026-01-05');await expect(page.locator('.receipt-list')).toContainText('No receipts to show for that day');
}));

test('till: menu editor with a staff code, and an on the house order approved by an admin',{timeout:120000},async()=>fixture(async({open,owner,meal})=>{
  await owner.send('/api/admin/accounts',{name:'Olga',role:'owner',password:'olga-long-password',powers:['house']});
  const till=await open('pos'),admin=await open('admin','olga-long-password'),{page}=till;
  await page.evaluate(()=>{window.print=()=>{window.printed=(window.printed??0)+1;};});
  await page.getByRole('button',{name:/^Table 4, .*free$/}).click();await page.getByRole('button',{name:'Yes, Table 4',exact:true}).click();
  await add(page,meal);await page.getByRole('button',{name:'On the house',exact:true}).click();
  await expect(page.getByRole('dialog')).toContainText('Olga must approve it');await shot(page,'till-house');
  await page.getByRole('button',{name:'Ask for approval',exact:true}).click();
  await expect(page.locator('.seats-view')).toContainText('waiting for Olga to approve');
  await expect(page.getByText('Resume unfinished order')).toHaveCount(0);
  const popup=admin.page.getByRole('dialog',{name:'On the house · Table 4'});await expect(popup).toContainText(meal.name);await shot(admin.page,'admin-house-alert');
  await popup.getByRole('button',{name:'Approve',exact:true}).click();
  await page.locator('.views').getByRole('button',{name:/^Requests/}).click();
  await expect(page.locator('.request-card')).toContainText('Not printed yet');
  await page.locator('.request-card').getByRole('button',{name:'Print',exact:true}).click();
  await expect(page.locator('.request-card').getByRole('button',{name:'Print again'})).toBeVisible();
  assert.equal(await page.evaluate(()=>window.printed),1);await expect(page.locator('.print-receipt')).toContainText('ON THE HOUSE ORDER');
  // The menu editor asks for a code by itself.
  await owner.send('/api/admin/staff',{name:'Cora',role:'pos',code:'8080'});
  await more(page,'Edit menu (staff code)');await page.locator('.till-menu').getByRole('searchbox').fill(meal.name);await shot(page,'till-menu');
  await page.locator('.till-menu-item').filter({hasText:meal.name}).click();
  await page.getByLabel('New price (₱)').fill('250');await page.getByRole('button',{name:'Save price'}).click();
  await page.getByRole('dialog',{name:'Are you sure?'}).getByRole('button').last().click();
  await expect(page.locator('.staff-code-host')).toContainText('staff code');await page.keyboard.type('8080');await page.keyboard.press('Enter');
  await expect(page.locator('.till-menu-item').filter({hasText:meal.name})).toContainText('₱250.00');
  await expect(admin.page.getByRole('dialog').filter({hasText:'Cora'})).toBeVisible();await shot(admin.page,'admin-menu-alert');
}));

test('owner: every page opens, a message reaches the waiter, and accounts see only their pages',{timeout:120000},async()=>fixture(async({open,owner,meal})=>{
  const {page}=owner,waiter=await open('waiter');
  await order(waiter.send,'owner-pages',1,meal);await owner.send('/api/orders',{clientId:'owner-paid',items:[{menuItemId:meal.id,qty:2}],cashTenderedCents:40000});
  await page.reload();
  for(const [hash,text] of [['dashboard','Overview'],['sales','Morning|Afternoon'],['sheet','Table'],['performance','Performance'],['tables','price'],['inventory','Kitchen stock book'],['staff','Admin accounts'],['activity','Activity'],['live','Latest receipts'],['messages','Message'],['chat','chat'],['house','On the house']]){
    await page.goto(page.url().split('#')[0]+'#'+hash);
    await expect(page.locator('.owner-sidebar a[aria-current=page]')).toHaveAttribute('href','#'+hash);await expect(page.locator('main.admin')).toContainText(new RegExp(text,'i'));
    await page.waitForTimeout(300);await shot(page,'admin-'+hash);
  }
  await page.goto(page.url().split('#')[0]+'#messages');
  await page.getByRole('main').locator('select').first().selectOption('waiter');await page.getByRole('main').locator('textarea').first().fill('Table 1 is a birthday');await page.getByRole('button',{name:/^Send/}).first().click();
  const note=waiter.page.getByRole('dialog');await expect(note).toContainText('Table 1 is a birthday');await shot(waiter.page,'waiter-message');
  await note.getByRole('textbox').fill('Noted');await note.getByRole('button',{name:'Send reply'}).click();
  await expect(page.locator('main.admin')).toContainText('Noted');

  await owner.send('/api/admin/accounts',{name:'Mia',role:'manager',pages:['sales'],password:'mia-long-password'});
  await owner.send('/api/admin/accounts',{name:'Ivy',role:'inventory',password:'ivy-long-password'});
  const mia=await open('admin','mia-long-password');
  await expect(mia.page.locator('.owner-sidebar nav a')).toHaveText([/Sales/,/Table sheet/,/Chat/]);await expect(mia.page.getByRole('button',{name:'Reset statistics'})).toHaveCount(0);
  await expect(mia.page.locator('tr.receipt')).not.toHaveCount(0);
  const ivy=await open('admin','ivy-long-password');
  await expect(ivy.page.locator('.owner-sidebar')).toHaveCount(0);await expect(ivy.page.locator('main.admin')).toContainText('Inventory');await shot(ivy.page,'inventory-office');
}));

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { chromium, webkit, expect } from '@playwright/test';
import { launch } from './support/server.mjs';

const executablePath = process.env.PLAYWRIGHT_EXECUTABLE_PATH || [
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
].find(file => fs.existsSync(file));
const profiles = [[600,800],[600,960],[768,1024],[800,1280],[820,1180],[834,1194],
  [1024,1366],[800,500],[960,540],[1024,600],[1180,820],[1194,834],[1280,800],[1366,1024],[1440,900]];

async function fixture(run) {
  const app = await launch(); let browser;
  try {
    const engine=process.env.TABLET_BROWSER==='webkit'?webkit:chromium;
    browser = await engine.launch({headless:true,...(engine===chromium&&executablePath?{executablePath}:{})});
    const context = await browser.newContext({hasTouch:true,isMobile:true,deviceScaleFactor:1,
      viewport:{width:1024,height:600},serviceWorkers:'block'});
    await context.request.post(app.base+'/rairock/api/login',{data:{role:'admin',secret:'test-password'}});
    const meal = await (await context.request.post(app.base+'/rairock/api/menu/requests',{data:{name:'Tablet audit meal',category:'Seafood',priceCents:10000,sendsToKitchen:true}})).json();
    const page = await context.newPage(), errors = [];
    page.on('pageerror',e=>errors.push(e.message));
    try{await run({app,context,page,meal});}catch(e){await shot(page,"audit-failure");throw e;}
    assert.deepEqual(errors,[]);
  } finally {await browser?.close();await app.close();}
}
async function shot(page,name) {
  if(!process.env.RAIROCK_SCREENSHOT_DIR)return;
  fs.mkdirSync(process.env.RAIROCK_SCREENSHOT_DIR,{recursive:true});
  await page.screenshot({path:path.join(process.env.RAIROCK_SCREENSHOT_DIR,name+'.png')});
}
async function start({app,page}) {
  await page.goto(app.base+'/rairock/pos');
  await page.getByRole('button',{name:/Takeout.*no table/}).tap();
  await page.getByRole('searchbox',{name:'Search the menu'}).fill('Tablet audit meal');
  await page.getByRole('button',{name:/^Tablet audit meal,/}).tap();
}
async function checkFrame(page,label) {
  await page.evaluate(()=>document.fonts.ready);
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  const info=await page.evaluate(()=>({w:innerWidth,h:innerHeight,sw:document.documentElement.scrollWidth,sh:document.documentElement.scrollHeight}));
  assert(info.sw<=info.w+1&&info.sh<=info.h+1,`${label}: page overflow ${JSON.stringify(info)}`);
}
async function cashControls(page,label) {
  const controls=await page.locator('.pay-panel button,.pay-panel input').evaluateAll(nodes=>nodes.map(el=>{
    const r=el.getBoundingClientRect();return {name:el.textContent||el.getAttribute('aria-label'),x:r.x,y:r.y,right:r.right,bottom:r.bottom,width:r.width,height:r.height};
  }).filter(r=>r.width&&r.height));
  const size=page.viewportSize();
  for(const r of controls)assert(r.x>=0&&r.right<=size.width+1&&r.y>=0&&r.bottom<=size.height+1&&r.height>=44,`${label}: unusable cash control ${JSON.stringify(r)}`);
  for(let i=0;i<controls.length;i++)for(let j=i+1;j<controls.length;j++) {
    const a=controls[i],b=controls[j];
    assert(!(Math.min(a.right,b.right)-Math.max(a.x,b.x)>1&&Math.min(a.bottom,b.bottom)-Math.max(a.y,b.y)>1),`${label}: overlapping ${a.name}/${b.name}: ${JSON.stringify(controls)}`);
  }
}

test('tablet keyboard: Enter ends numeric entry without saving; bulk quantity, Undo and search are safe',{timeout:90000},async()=>fixture(async f=>{
  const {page,context,app}=f;await start(f);
  const search=page.getByRole('searchbox',{name:'Search the menu'});
  await search.focus();await search.press('Enter');await expect(search).not.toBeFocused();await expect(search).toHaveValue('Tablet audit meal');
  await page.getByRole('button',{name:'Set quantity for Tablet audit meal',exact:true}).tap();
  const qty=page.getByRole('spinbutton',{name:'Item quantity'});
  await qty.fill('20');await qty.press('Enter');await expect(qty).not.toBeFocused();
  await expect(page.getByRole('dialog',{name:'Quantity for Tablet audit meal'})).toBeVisible();
  await expect(page.locator('.cart-line .qty-value')).toHaveText('1');
  await page.getByRole('button',{name:'Save quantity',exact:true}).tap();await expect(page.locator('.cart-line .qty-value')).toHaveText('20');
  await page.getByRole('button',{name:'Undo',exact:true}).tap();await expect(page.locator('.cart-line .qty-value')).toHaveText('1');
  await page.getByRole('button',{name:'Clear menu search',exact:true}).tap();await expect(search).toHaveValue('');
  await page.getByRole('button',{name:'Discount',exact:true}).tap();
  const amount=page.getByLabel('Amount / percent');await amount.fill('10');await amount.press('Enter');await expect(amount).not.toBeFocused();
  await expect(page.getByRole('dialog',{name:'Discount',exact:true})).toBeVisible();
  await page.getByRole('button',{name:'Cancel',exact:true}).tap();
  await page.getByRole('button',{name:'Add note for Tablet audit meal',exact:true}).tap();
  const note=page.getByLabel('Preparation note (optional)');await note.fill('No onions');await note.press('Enter');await note.pressSequentially('Sauce separately');
  await expect(note).toHaveValue('No onions\nSauce separately');await expect(note).toBeFocused();
  // RaiRock's on-screen keyboard is the tablet's only keyboard; Hide closes it.
  await page.getByRole('group',{name:'On-screen keyboard'}).getByRole('button',{name:'Hide the keyboard',exact:true}).tap();await expect(note).not.toBeFocused();
  await expect(page.getByRole('group',{name:'On-screen keyboard'})).toHaveCount(0);
  await expect(page.getByRole('dialog',{name:'Note for Tablet audit meal'})).toBeVisible();
  await page.getByRole('button',{name:'Save note',exact:true}).tap();
  await page.getByRole('button',{name:'Set quantity for Tablet audit meal',exact:true}).tap();
  await qty.fill('100');await expect(page.getByRole('button',{name:'Save quantity',exact:true})).toBeDisabled();
  await qty.fill('0');await expect(page.getByRole('button',{name:'Save quantity',exact:true})).toBeDisabled();
  await qty.fill('5');await qty.press('Enter');await page.getByRole('button',{name:'Save quantity',exact:true}).tap();
  await expect(page.locator('.cart-line')).toContainText('No onions');
  await page.getByRole('button',{name:'Discount',exact:true}).tap();await page.getByLabel('Discount type',{exact:true}).selectOption('shared');
  await page.getByRole('button',{name:'Apply discount',exact:true}).tap();
  await page.getByRole('button',{name:'Set quantity for Tablet audit meal',exact:true}).tap();await qty.fill('2');await page.getByRole('button',{name:'Save quantity',exact:true}).tap();
  await expect(page.locator('.pos-cart .totals')).toContainText('160.00');
  await expect(page.locator('.dining-error')).toHaveCount(0);
  await page.reload();await page.getByRole('button',{name:'Takeout - 2 items',exact:true}).tap();
  await expect(page.locator('.cart-line')).toContainText('No onions');await expect(page.locator('.cart-line .qty-value')).toHaveText('2');
  assert.equal((await(await context.request.get(app.base+'/rairock/api/pos/unpaid')).json()).length,0);
}));

test('tablet menu at every size: results stay tappable and rapid ordering retains each quantity',{timeout:90000},async()=>fixture(async f=>{
  const {page}=f;await start(f);
  let qty=1;
  for(const [width,height] of profiles){
    await page.setViewportSize({width,height});await checkFrame(page,`menu ${width}x${height}`);
    const grid=await page.locator('.menu-grid').boundingBox();assert(grid.height>=92,`menu squeezed at ${width}x${height}: ${grid.height}`);
    const item=page.getByRole('button',{name:/^Tablet audit meal,/});await item.scrollIntoViewIfNeeded();await expect(item,`item at ${width}x${height}`).toBeInViewport({ratio:.99});await item.tap();qty++;
    await expect(page.locator('.cart-line .qty-value')).toHaveText(String(qty));
    await expect(page.getByRole('button',{name:/Next: Pay & print/})).toBeInViewport({ratio:.99});
    if(width===800||width===600)await shot(page,`audit-menu-${width}x${height}`);
  }
}));

test('busy cashier: a rapid repeat completion cannot bypass the seating check or submit twice',{timeout:90000},async()=>fixture(async({app,context,page})=>{
  await page.goto(app.base+'/rairock/pos');await page.getByRole('button',{name:/^Table 1, .*free$/}).tap();await page.getByRole('button',{name:'Yes, Table 1',exact:true}).tap();
  await page.getByRole('searchbox',{name:'Search the menu'}).fill('Tablet audit meal');await page.getByRole('button',{name:/^Tablet audit meal,/}).tap();
  await page.getByRole('button',{name:/Next: Send order/}).tap();
  let release,checks=0,posts=0;
  const gate=new Promise(resolve=>{release=resolve;});
  await page.route('**/api/tables',async route=>{checks++;await gate;await route.continue();});
  page.on('request',r=>{if(r.method()==='POST'&&r.url().endsWith('/api/orders'))posts++;});
  const complete=page.getByRole('button',{name:'Yes, send to Table 1',exact:true});
  await complete.evaluate(el=>{el.click();el.click();el.click();});
  await expect(complete).toBeDisabled();await expect.poll(()=>checks).toBe(1);assert.equal(posts,0);
  release();await expect(page.locator('.seats-view')).toBeVisible();assert.equal(posts,1);
  assert.equal((await(await context.request.get(app.base+'/rairock/api/pos/unpaid')).json()).length,1);
  assert.equal((await(await context.request.get(app.base+'/rairock/api/admin/day')).json()).summary.order_count,0);
}));

test('tablet checkout across sizes: native keypad Enter never pays; all cash controls remain reachable',{timeout:150000},async()=>fixture(async f=>{
  const {page,app,context}=f;await start(f);
  await page.getByRole('button',{name:/Next: Pay & print/}).tap();
  for(const [width,height] of profiles){await page.setViewportSize({width,height});await checkFrame(page,`review ${width}x${height}`);await page.getByRole('button',{name:'Yes, lock it in',exact:true}).scrollIntoViewIfNeeded();await expect(page.getByRole('button',{name:'Yes, lock it in',exact:true})).toBeInViewport({ratio:1});}
  await page.getByRole('button',{name:'Yes, lock it in',exact:true}).tap();
  for(const [width,height] of profiles){
    await page.setViewportSize({width,height});await checkFrame(page,`payment ${width}x${height}`);await cashControls(page,`${width}x${height}`);
    for(const control of [page.locator(".pay-summary .summary-lines li").first(),page.locator(".pay-total"),page.getByRole("button",{name:"Back to order",exact:true}),page.getByRole("button",{name:"Discount",exact:true})])await expect(control,`receipt control at ${width}x${height}`).toBeInViewport({ratio:.99});
    if([600,768,1024,1440].includes(width))await shot(page,`audit-payment-${width}x${height}`);
  }
  // RaiRock's own keypad is the only one: the tablet keyboard switch is gone.
  await expect(page.getByRole('button',{name:'Tablet keypad',exact:true})).toHaveCount(0);
  const cash=page.getByLabel('Cash received',{exact:true});await expect(cash).toHaveAttribute('inputmode','none');
  await cash.fill('100');
  await expect(page.getByRole('button',{name:'Complete sale',exact:true})).toBeEnabled();
  assert.equal((await(await context.request.get(app.base+'/rairock/api/admin/day')).json()).summary.order_count,0);
  await cash.fill('bad');await expect(cash).toHaveValue('100');
  await cash.fill('0');await cash.press('Enter');await expect(page.getByRole('button',{name:'Complete sale',exact:true})).toBeDisabled();
  await cash.fill('100');await cash.focus();await page.getByRole('button',{name:'7',exact:true}).tap();await expect(cash).toHaveValue('1007');
  // The cash box keeps its own keypad: no letter keyboard and no tablet keyboard opens over it.
  await expect(page.getByRole('group',{name:'On-screen keyboard'})).toHaveCount(0);
  await page.getByRole('button',{name:'Exact',exact:true}).tap();await page.getByRole('button',{name:'Complete sale',exact:true}).tap();
  await expect(page.getByRole('dialog',{name:'Print receipt?',exact:true})).toBeVisible();
  assert.equal((await(await context.request.get(app.base+'/rairock/api/admin/day')).json()).summary.order_count,1);
}));

test('busy tablet: long unpaid queues do not squeeze out tables, and last order stays payable',{timeout:90000},async()=>fixture(async({app,context,page,meal})=>{
  for(let n=0;n<24;n++){
    const response=await context.request.post(app.base+'/rairock/api/orders',{data:{clientId:`audit-unpaid-${n}`,station:'cashier',deferredPayment:true,items:[{menuItemId:meal.id,qty:1}]}});
    assert(response.ok(),await response.text());
  }
  await page.goto(app.base+'/rairock/pos');await expect(page.getByRole('button',{name:'Unpaid orders (24)',exact:true})).toBeVisible();
  for(const [width,height] of profiles){
    await page.setViewportSize({width,height});await checkFrame(page,`busy tables ${width}x${height}`);
    const map=await page.locator('.floor-map svg').boundingBox();assert(map.height>=90,`map squeezed at ${width}x${height}: ${map.height}`);
    const label=await page.locator('.fm-table>text').first().evaluate(el=>({size:parseFloat(getComputedStyle(el).fontSize),scale:el.getScreenCTM().a}));
    assert(label.size*label.scale>=18,`table labels must be readable at ${width}x${height}: ${JSON.stringify(label)}`);
    await page.getByRole('button',{name:'Fit map',exact:true}).tap();
    await expect(page.locator('.fm-table').last()).toBeInViewport({ratio:1});
    await page.getByRole('button',{name:'Unpaid orders (24)',exact:true}).tap();
    await expect(page.locator('.unpaid-orders button').filter({hasText:/^Pay /})).toHaveCount(24);
    await page.locator('.unpaid-orders').evaluate(el=>{el.scrollTop=el.scrollHeight;});
    await expect(page.locator('.unpaid-orders button').last()).toBeInViewport({ratio:1});
    await page.getByRole('button',{name:'Back to tables',exact:true}).tap();
    await page.getByRole('button',{name:'Larger tables',exact:true}).tap();
    if(width===600||width===1024||width===1440)await shot(page,`audit-busy-tables-${width}x${height}`);
    await page.getByRole('button',{name:'Smaller tables',exact:true}).tap();
  }
  await page.getByRole('button',{name:'Larger tables',exact:true}).tap();
  await expect(page.getByRole('group',{name:'Map zoom'})).toContainText('125%');
  await page.getByRole('button',{name:'Fit map',exact:true}).tap();
  await expect(page.getByRole('group',{name:'Map zoom'})).toContainText('100%');
  await page.getByRole('button',{name:'Unpaid orders (24)',exact:true}).tap();
  await page.locator('.unpaid-orders').evaluate(el=>{el.scrollTop=el.scrollHeight;});
  await page.locator('.unpaid-orders button').filter({hasText:/^Pay /}).last().tap();await expect(page.locator('.completion-view')).toContainText('UNPAID');
}));

test('keyboard visual viewport: portion and shared-discount dialogs stay above an overlay keyboard',{timeout:90000},async()=>fixture(async f=>{
  const {page}=f;
  await page.addInitScript(()=>{
    const viewport=new EventTarget();Object.assign(viewport,{scale:1,offsetTop:0,height:innerHeight});
    Object.defineProperty(window,'visualViewport',{configurable:true,value:viewport});
    window.auditKeyboard=(height,top=0)=>{viewport.height=height;viewport.offsetTop=top;viewport.dispatchEvent(new Event('resize'));};
  });
  await start(f);await page.getByRole('button',{name:'Discount',exact:true}).tap();
  await page.getByLabel('Discount type',{exact:true}).selectOption('shared');
  for(const [width,height] of [[600,960],[768,1024],[1024,600],[1366,1024]]){
    await page.setViewportSize({width,height});
    // RaiRock's on-screen keyboard is the only one: the dialog ends above it and its save button stays reachable.
    await page.getByLabel('People sharing selected food').focus();
    const board=page.getByRole('group',{name:'On-screen keyboard'});await expect(board).toBeVisible();
    await expect(page.getByRole('button',{name:'Done typing',exact:true})).toHaveCount(0);
    await expect.poll(async()=>{const d=await page.getByRole('dialog',{name:'Discount',exact:true}).boundingBox(),k=await board.boundingBox();return d.y>=0&&d.y+d.height<=k.y+1;}).toBe(true);
    await page.getByRole('button',{name:'Apply discount',exact:true}).scrollIntoViewIfNeeded();
    const r=await page.getByRole('button',{name:'Apply discount',exact:true}).boundingBox(),k=await board.boundingBox();assert(r.y+r.height<=k.y+1,`discount save hidden by keyboard at ${width}`);
    await shot(page,`audit-keyboard-dialog-${width}x${height}`);
    await board.getByRole('button',{name:'Hide the keyboard',exact:true}).tap();await expect(board).toHaveCount(0);
  }
  await page.getByRole('button',{name:'Cancel',exact:true}).tap();
  await page.evaluate(()=>window.auditKeyboard(innerHeight));
  await page.getByRole('searchbox',{name:'Search the menu'}).fill('Grilled Pompano');
  await page.getByRole('button',{name:/^Grilled Pompano,/}).tap();
  for(const [width,height] of [[600,960],[1024,600]]){
    await page.setViewportSize({width,height});const visibleHeight=Math.max(300,height-320);
    await page.evaluate(h=>window.auditKeyboard(h,12),visibleHeight);
    // The app keypad types into whichever field was tapped; the tablet keyboard stays closed.
    const weight=page.getByRole('textbox',{name:'Weight',exact:true});await expect(weight).toHaveAttribute('inputmode','none');
    await weight.tap();await weight.fill('');const keys=page.getByRole('group',{name:'Weight keypad'});
    for(const key of ['1','.','2'])await keys.getByRole('button',{name:key,exact:true}).tap();
    await expect(weight).toHaveValue('1.2');await expect(weight).toBeFocused();
    await expect(page.getByRole('button',{name:'Done typing',exact:true})).toHaveCount(0);
    await expect(page.getByRole('group',{name:'On-screen keyboard'}),'fields with their own keypad never open the letter keyboard').toHaveCount(0);
    const dialog=page.getByRole('dialog',{name:'Weight / price',exact:true});await expect(dialog).toBeVisible();
    const add=page.getByRole('button',{name:'Add portion',exact:true});await add.scrollIntoViewIfNeeded();
    const r=await add.boundingBox();assert(r.y>=12&&r.y+r.height<=12+visibleHeight,`portion action hidden at ${width}x${height}`);
  }
  await page.getByRole('button',{name:'Cancel',exact:true}).tap();
}));

test('keypads: a key acts on touch-down, and overlapping thumbs lose no digit',{timeout:90000},async()=>{
  const app=await launch();let browser;
  try{
    browser=await chromium.launch({headless:true,...(executablePath?{executablePath}:{})});
    const context=await browser.newContext({viewport:{width:1280,height:800},hasTouch:true,isMobile:true,serviceWorkers:'block'});
    await context.request.post(app.base+'/rairock/api/login',{data:{role:'admin',secret:'test-password'}});
    await context.request.post(app.base+'/rairock/api/menu/requests',{data:{name:'Quick meal',category:'Seafood',priceCents:19900,sendsToKitchen:true}});
    await context.request.post(app.base+'/rairock/api/admin/staff',{data:{name:'Ana',role:'pos',code:'2468'}});
    // Signed in as the cashier: the owner isn't asked for a code.
    await context.clearCookies();await context.request.post(app.base+'/rairock/api/login',{data:{role:'pos',secret:'2468'}});
    const page=await context.newPage(),cdp=await context.newCDPSession(page);
    // Both fingers are down together: the second lands before the first lifts.
    const overlap=async(...keys)=>{
      const points=[];
      for(const [id,key] of keys.entries()){const b=await key.boundingBox();points.push({id,x:b.x+b.width/2,y:b.y+b.height/2});await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:points});}
    };
    const lift=()=>cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
    await page.goto(app.base+'/rairock/pos');
    await page.getByRole('button',{name:'Takeout · no table'}).tap();
    await page.getByRole('searchbox',{name:'Search the menu'}).fill('Quick meal');
    await page.getByRole('button',{name:/^Quick meal,/}).tap();
    await page.getByRole('button',{name:'Next: Pay & print',exact:true}).tap();
    await page.getByRole('button',{name:'Yes, lock it in',exact:true}).tap();
    const pad=page.getByRole('group',{name:'Cash keypad'}),digit=d=>pad.getByRole('button',{name:d,exact:true});
    await overlap(digit('5'),digit('0'));await expect(page.getByLabel('Cash received')).toHaveValue('50');await lift();
    await digit('0').tap();await expect(page.getByLabel('Cash received')).toHaveValue('500');
    // The amount is still kept with the draft once typing pauses.
    await expect.poll(()=>page.evaluate(()=>JSON.parse(localStorage.getItem('5way.rairock.drafts.cashier.v1')).entries.takeout.cash)).toBe('500');
    await page.getByRole('button',{name:'Complete sale'}).tap();
    const code=page.getByRole('group',{name:'Staff code keypad'}),key=d=>code.getByRole('button',{name:d,exact:true});
    await key('2').waitFor();
    await overlap(key('2'),key('4'));await expect(page.locator('.staff-code-dots .on')).toHaveCount(2);await lift();
    await expect(page.locator('.staff-code-dots .on')).toHaveCount(2);
    await key('6').tap();await key('8').tap();await page.getByRole('button',{name:'Continue',exact:true}).tap();
    await expect(page.getByRole('dialog',{name:'Print receipt?'})).toBeVisible();
  }finally{await browser?.close();await app.close();}
});

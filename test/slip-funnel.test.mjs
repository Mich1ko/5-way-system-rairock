import test from 'node:test';
import assert from 'node:assert/strict';
import { io } from 'socket.io-client';
import { launch } from './support/server.mjs';

// Slips funnel to the till's printer when their own station can't print them.
async function setup() {
  const app = await launch(), sockets = [];
  const [owner, pos, waiter, kitchen] = await Promise.all(['admin', 'pos', 'waiter', 'kitchen'].map(r => app.login(r)));
  const screen = async (name, cookie, { mirror = false, prints, ok = true } = {}) => {
    const socket = io(app.base, { auth: { store: 'rairock', screen: name, mirror }, extraHeaders: { cookie }, transports: ['websocket'] }), got = [], lost = [];
    sockets.push(socket);
    socket.on('screen.check', answer => answer(prints === undefined ? {} : { prints }));
    socket.on('slips.takeover', (data, answer) => { got.push(...data.slips); answer({ ok }); });
    socket.on('slips.unprinted', data => lost.push(data));
    await new Promise((resolve, reject) => { socket.once('connect', resolve); socket.once('connect_error', reject); });
    return { socket, got, lost };
  };
  const food = (await app.request('/api/admin/menu', owner)).data.find(m => m.sends_to_kitchen && m.pricing_mode === 'fixed' && m.available !== 0);
  let n = 0;
  const order = () => app.request('/api/orders', waiter, { clientId: `funnel-${++n}`, deferredPayment: true, items: [{ menuItemId: food.id, qty: 2, note: 'no chili' }] });
  const close = async () => { sockets.forEach(s => s.disconnect()); await app.close(); };
  return { app, screen, order, food, pos, waiter, kitchen, close };
}
const until = async ok => { for (let i = 0; i < 80; i++) { if (ok()) return; await new Promise(r => setTimeout(r, 50)); } assert.fail('nothing arrived'); };

test("a waiter's order prints at the till when no kitchen screen is printing it", async () => {
  const t = await setup();
  try {
    const till = await t.screen('pos', t.pos);
    await t.screen('kitchen', t.kitchen, { prints: false });
    const saved = await t.order();
    assert.equal(saved.status, 201, JSON.stringify(saved.data));
    await until(() => till.got.length);
    assert.equal(till.got[0].id, saved.data.id);
    assert.deepEqual(till.got[0].items.map(i => [i.qty, i.note]), [[2, 'no chili']]);
  } finally { await t.close(); }
});

test('the till prints nothing for a waiter order a kitchen screen takes, and the waiter hears when no till can', async () => {
  const t = await setup();
  try {
    const till = await t.screen('pos', t.pos), cook = await t.screen('kitchen', t.kitchen);
    await t.order();
    await new Promise(r => setTimeout(r, 500));
    assert.equal(till.got.length, 0);
    till.socket.disconnect(); cook.socket.disconnect();
    const panel = await t.screen('waiter', t.waiter);
    await t.order();
    await until(() => panel.lost.length);
  } finally { await t.close(); }
});

test('a kitchen tablet hands the slips it cannot print to the till', async () => {
  const t = await setup();
  try {
    const slips = [{ label: 'O-1', table_name: 'Table 1', items: [{ qty: 1, name: 'Pompano' }], unit_price_cents: 99 }];
    const send = cookie => t.app.request('/api/kitchen/takeover', cookie, { slips });
    assert.equal((await send(t.kitchen)).status, 503);
    const mirror = await t.screen('pos', t.pos, { mirror: true });
    assert.equal((await send(t.kitchen)).status, 503, 'a terminal mirror is not a till');
    const till = await t.screen('pos', t.pos);
    assert.equal((await send(t.kitchen)).status, 200);
    assert.equal(till.got[0].items[0].name, 'Pompano'); assert.equal(mirror.got.length, 0);
    assert.equal((await send(t.waiter)).status, 403);
    assert.equal((await t.app.request('/api/kitchen/takeover', t.kitchen, { slips: [] })).status, 400);
  } finally { await t.close(); }
});

test('every tablet sees who holds the cashier and kitchen printers, and prints on the kitchen one through its tablet', async () => {
  const t = await setup();
  try {
    const holders = async () => (await t.app.request('/api/printers', t.waiter)).data;
    const print = (cookie, slip = {}) => t.app.request('/api/printers/print', cookie, { printer: 'kitchen', slips: [{ id: 7, kitchen_ticket_revision: 1, label: '1001', items: [{ qty: 1, name: 'Pompano' }], ...slip }] });
    assert.deepEqual(await holders(), { cashier: null, kitchen: null });
    const till = await t.screen('pos', t.pos), panel = await t.screen('waiter', t.waiter), cook = await t.screen('kitchen', t.kitchen, { prints: false });
    const mirror = await t.screen('pos', t.pos, { mirror: true });
    let told = 0; cook.socket.on('printers.updated', () => told++);
    till.socket.emit('printer.share', { holds: ['cashier', 'nonsense'], names: { cashier: ' Printer001 ' } });
    await until(() => told === 1);
    mirror.socket.emit('printer.share', { holds: ['kitchen'], names: { kitchen: 'Mirror' } });
    assert.equal((await print(t.pos)).data.ok, false, 'nobody holds the kitchen printer');
    panel.socket.emit('printer.share', { holds: ['kitchen'], names: {} });
    await until(() => told === 2);
    let now = await holders();
    assert.deepEqual([now.cashier.role, now.cashier.printer, now.kitchen.role, now.kitchen.printer], ['pos', 'Printer001', 'waiter', null]);
    assert.deepEqual((await print(t.pos)).data, { ok: true, by: 'waiter' });
    assert.deepEqual([panel.got[0].id, panel.got[0].kitchen_ticket_revision, panel.got[0].items[0].name], [7, 1, 'Pompano']);
    // A waiter's own order goes to the tablet with the kitchen printer, not the till.
    const saved = await t.order();
    await until(() => panel.got.length === 2);
    assert.equal(panel.got[1].id, saved.data.id); assert.equal(till.got.length, 0);
    assert.equal((await print(t.kitchen)).status, 403);
    assert.equal((await t.app.request('/api/printers/print', t.pos, { printer: 'cashier', slips: [{ items: [] }] })).status, 400);
    panel.socket.disconnect();
    await until(() => told === 3);
    assert.equal((await holders()).kitchen, null);
  } finally { await t.close(); }
});

test('the till prints a waiter order when the tablet with the kitchen printer cannot', async () => {
  const t = await setup();
  try {
    const till = await t.screen('pos', t.pos), panel = await t.screen('waiter', t.waiter, { ok: false });
    panel.socket.emit('printer.share', { holds: ['kitchen'], names: { kitchen: 'Printer002' } });
    await new Promise(r => setTimeout(r, 200));
    const saved = await t.order();
    await until(() => till.got.length);
    assert.equal(till.got[0].id, saved.data.id); assert.equal(panel.got.length, 1);
  } finally { await t.close(); }
});

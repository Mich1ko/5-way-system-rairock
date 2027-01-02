// Every slip ends up on paper at one printer, the till's, whenever its station can't print it itself.
import { portionLabel } from './sale-portions.js';
import { stationItems, ticketRevisionField } from './preparation.js';

// Screens really open on a device. The owner's terminal mirrors don't count: they aren't a real tablet.
const screens = (io, role) => [...io.sockets.sockets.values()].filter(s => s.data.screen === role && !s.data.mirror);

// The restaurant's two printers, shared by every tablet. Each is linked (Bluetooth or USB) to one tablet: the till, a
// waiter's or the kitchen's. That tablet says it holds it ('printer.share'), and what other tablets print on that
// printer goes through the server to it, because a printer takes one tablet at a time.
export const PRINTERS = ['cashier', 'kitchen'];
const HOLDER_SCREENS = ['pos', 'waiter', 'kitchen'];
const PLACE = { pos: 'the till', waiter: 'a waiter tablet', kitchen: 'the kitchen tablet' };
const printerName = v => typeof v === 'string' && v.trim() ? v.trim().slice(0, 40) : null;

// Listens to what one tablet says it holds, and tells every tablet when that changes.
export function sharePrinters(io, socket) {
  const changed = () => { for (const role of HOLDER_SCREENS) for (const s of screens(io, role)) s.emit('printers.updated'); };
  socket.on('printer.share', info => {
    if (!HOLDER_SCREENS.includes(socket.data.screen) || socket.data.mirror) return;
    const holds = Array.isArray(info?.holds) ? PRINTERS.filter(p => info.holds.includes(p)) : [];
    const names = Object.fromEntries(holds.map(p => [p, printerName(info.names?.[p])]));
    const before = JSON.stringify([socket.data.holds ?? [], socket.data.printerNames ?? {}]);
    socket.data.holds = holds; socket.data.printerNames = names;
    if (JSON.stringify([holds, names]) !== before) changed();
  });
  socket.on('disconnect', () => { if (socket.data.holds?.length) changed(); });
}

export function slipFunnel(io) {
  const holders = printer => HOLDER_SCREENS.flatMap(role => screens(io, role)).filter(s => s.data.holds?.includes(printer));
  // Which tablet holds each printer right now, for the printer strip on every tablet.
  const printerHolders = () => Object.fromEntries(PRINTERS.map(p => {
    // Two tablets can say they hold one: the one whose printer is really linked is shown.
    const all = holders(p), s = all.find(h => h.data.printerNames?.[p]) ?? all[0];
    return [p, s ? { place: PLACE[s.data.screen], role: s.data.screen, who: s.data.holderName ?? null, printer: s.data.printerNames?.[p] ?? null } : null];
  }));
  // Prints slips on the tablet holding that printer. Resolves to that tablet's screen, or null when none printed them.
  async function askPrinter(printer, slips, ms = 15_000) {
    for (const s of holders(printer)) {
      if ((await s.timeout(ms).emitWithAck('slips.takeover', { slips, shared: true }).catch(() => null))?.ok) return s.data.screen;
    }
    return null;
  }
  // The screens that will print or show their own tickets right now. A tablet that lost its wifi stays connected on
  // the server for a while, so each one is asked and only those that reply count, and not one with printing off.
  async function answering(role, ms = 2500) {
    const replies = await Promise.all(screens(io, role).map(s => s.timeout(ms).emitWithAck('screen.check').then(r => r?.prints === false ? 0 : 1, () => 0)));
    return replies.reduce((a, b) => a + b, 0);
  }
  // The first till that answers prints them.
  async function handToTill(slips, ms = 8000) {
    for (const s of screens(io, 'pos')) {
      if ((await s.timeout(ms).emitWithAck('slips.takeover', { slips }).catch(() => null))?.ok) return true;
    }
    return false;
  }
  // A waiter's order, once it's saved: the waiter's tablet has no printer, so the food prints at the till when no
  // kitchen screen or laptop kitchen printer is there to take it: on the tablet holding the kitchen printer, or else
  // the till's own. If no till takes it, the waiters are told.
  async function printWaiterSlips(order, onLaptop) {
    const items = stationItems(order, 'kitchen');
    if (!items.length || onLaptop || await answering('kitchen') > 0) return;
    const slip = {
      id: order.id, kitchen_ticket_revision: order[ticketRevisionField('kitchen')] ?? 0,
      label: order.receipt_label ?? String(order.receipt_no), table_name: order.table_name ?? null, guests: order.guests ?? null,
      created_at: order.created_at, items: items.map(i => ({ qty: i.qty, name: portionLabel(i), note: i.note || null })),
    };
    if (await askPrinter('kitchen', [slip]) || await handToTill([slip])) return;
    for (const s of screens(io, 'waiter')) s.emit('slips.unprinted', { label: slip.label, table_name: slip.table_name });
  }
  return { answering, handToTill, printWaiterSlips, printerHolders, askPrinter };
}

const text = (v, max) => v == null ? null : String(v).slice(0, max);

const cleanSlips = slips => slips.map(s => ({ label: text(s.label, 40) ?? '', table_name: text(s.table_name, 60), guests: Number.isInteger(s.guests) ? s.guests : null,
  created_at: typeof s.created_at === 'string' ? s.created_at : null, banner: typeof s.banner === 'string' ? s.banner.slice(0, 40) : undefined, late: !!s.late,
  items: s.items.slice(0, 100).map(i => ({ qty: Number(i?.qty) || 0, name: text(i?.name, 120) ?? '', note: i?.note ? text(i.note, 300) : null })) }));
const areSlips = (slips, max) => Array.isArray(slips) && slips.length > 0 && slips.length <= max && slips.every(s => s && Array.isArray(s.items));

// `laptop`: the kitchen's printer on the restaurant laptop ({ online, name }), which no tablet holds.
export function registerSlipFunnel(app, requireRole, funnel, laptop = () => null) {
  // Which tablet holds each printer right now.
  app.get('/api/printers', requireRole('pos', 'waiter', 'kitchen'), (req, res) => {
    const held = funnel.printerHolders(), kitchen = laptop();
    if (kitchen) held.kitchen = { place: 'the laptop', role: 'laptop', who: null, printer: kitchen.name ?? 'Laptop printer' };
    res.json(held);
  });
  // A tablet prints kitchen slips on the kitchen printer another tablet holds. `by`: the screen that printed them, or
  // null when none did; a waiter's tablet has no main printer to fall back on, so its slips then go to the till.
  app.post('/api/printers/print', requireRole('pos', 'waiter'), async (req, res) => {
    const { printer, slips } = req.body ?? {};
    if (printer !== 'kitchen' || !areSlips(slips, 4)) return res.status(400).json({ error: 'Nothing to print' });
    // The order's own number and revision go along, so the kitchen knows which ticket this paper is.
    const clean = cleanSlips(slips).map((s, n) => ({ ...s, id: Number.isInteger(slips[n].id) ? slips[n].id : undefined, test: slips[n].test === true || undefined,
      kitchen_ticket_revision: Number.isInteger(slips[n].kitchen_ticket_revision) ? slips[n].kitchen_ticket_revision : undefined }));
    const waiter = req.role === 'waiter' || req.get('X-Rairock-Screen') === 'waiter';
    const by = await funnel.askPrinter(printer, clean) ?? (waiter && await funnel.handToTill(clean) ? 'pos' : null);
    res.json({ ok: !!by, by });
  });
  // A kitchen tablet whose printer is off, unpaired or out of reach sends the slips it couldn't print; a till
  // prints them instead. 503 when no till is open to take them, and the tablet keeps them waiting.
  app.post('/api/kitchen/takeover', requireRole('kitchen'), async (req, res) => {
    const slips = req.body?.slips;
    if (!areSlips(slips, 50)) return res.status(400).json({ error: 'Send the slips to print' });
    if (!await funnel.handToTill(cleanSlips(slips))) return res.status(503).json({ error: 'No till is open to print them' });
    res.json({ ok: true });
  });
}

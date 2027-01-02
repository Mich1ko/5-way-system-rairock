// Every slip ends up on paper at one printer, the till's, whenever its station can't print it itself.
import { portionLabel } from './sale-portions.js';
import { stationItems, ticketRevisionField } from './preparation.js';

// Screens really open on a device. The owner's terminal mirrors don't count: they aren't a real tablet.
const screens = (io, role) => [...io.sockets.sockets.values()].filter(s => s.data.screen === role && !s.data.mirror);

export function slipFunnel(io) {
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
  // kitchen screen or laptop kitchen printer is there to take it. If no till takes it, the waiters are told.
  async function printWaiterSlips(order, onLaptop) {
    const items = stationItems(order, 'kitchen');
    if (!items.length || onLaptop || await answering('kitchen') > 0) return;
    const slip = {
      id: order.id, kitchen_ticket_revision: order[ticketRevisionField('kitchen')] ?? 0,
      label: order.receipt_label ?? String(order.receipt_no), table_name: order.table_name ?? null, guests: order.guests ?? null,
      created_at: order.created_at, items: items.map(i => ({ qty: i.qty, name: portionLabel(i), note: i.note || null })),
    };
    if (await handToTill([slip])) return;
    for (const s of screens(io, 'waiter')) s.emit('slips.unprinted', { label: slip.label, table_name: slip.table_name });
  }
  return { answering, handToTill, printWaiterSlips };
}

const text = (v, max) => v == null ? null : String(v).slice(0, max);

export function registerSlipFunnel(app, requireRole, funnel) {
  // A kitchen tablet whose printer is off, unpaired or out of reach sends the slips it couldn't print; a till
  // prints them instead. 503 when no till is open to take them, and the tablet keeps them waiting.
  app.post('/api/kitchen/takeover', requireRole('kitchen'), async (req, res) => {
    const slips = req.body?.slips;
    if (!Array.isArray(slips) || !slips.length || slips.length > 50 || !slips.every(s => s && Array.isArray(s.items))) return res.status(400).json({ error: 'Send the slips to print' });
    const clean = slips.map(s => ({ label: text(s.label, 40) ?? '', table_name: text(s.table_name, 60), guests: Number.isInteger(s.guests) ? s.guests : null,
      created_at: typeof s.created_at === 'string' ? s.created_at : null, banner: typeof s.banner === 'string' ? s.banner.slice(0, 40) : undefined, late: !!s.late,
      items: s.items.slice(0, 100).map(i => ({ qty: Number(i?.qty) || 0, name: text(i?.name, 120) ?? '', note: i?.note ? text(i.note, 300) : null })) }));
    if (!await funnel.handToTill(clean)) return res.status(503).json({ error: 'No till is open to print them' });
    res.json({ ok: true });
  });
}

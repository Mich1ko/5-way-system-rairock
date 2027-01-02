import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { portionLabel } from './sale-portions.js';
import { PAYMENT_METHODS } from './payment.js';
import { registerCloudPrinting } from './cloud-printing.js';
import { registerStationPrinting } from './station-printing.js';
import { PREP_STATIONS, stationItems } from './preparation.js';

const clean = value => String(value ?? '').replace(/₱/g, 'PHP ').replace(/×/g, 'x').normalize('NFKD').replace(/[^\x20-\x7e]/g, '');
export function receiptBytes(order, config = {}) {
  if (!order || !Array.isArray(order.items) || order.items.length > 200) throw new Error('Invalid receipt');
  const money = value => { if (!Number.isFinite(value)) throw new Error('Invalid receipt amount'); return `PHP ${(value / 100).toFixed(2)}`; };
  let discount; try { const stored=JSON.parse(order.discount_json || 'null');discount=stored?.table_discount??stored; } catch {}
  const lines = [];
  const line = text => { const s = clean(text); for (let i = 0; i < s.length; i += 32) lines.push(s.slice(i, i + 32)); };
  const pair = (name, value) => { line(name); lines.push(value.padStart(32)); };
  line(config.name || 'RaiRock Seafoods');
  if (config.title) line(config.title);
  for (const h of config.header || []) line(h);
  if (order.test) line('TEST ONLY - NOT A SALE');
  else {
    if(order.heading)line(order.heading);
    if (!order.heading&&(order.status === 'open' || order.unpaid)) line('CASHIER ORDER COPY - UNPAID');
    if (order.reprint) line('REPRINT');
    if (order.offline) line('PROVISIONAL - SAVED OFFLINE');
    line(`Order #${order.receipt_label ?? (order.station === 'barista' ? `B-${String(order.receipt_no).padStart(4, '0')}` : order.receipt_no ?? 'pending')}`);
  }
  const date = new Date(order.created_at);
  if (!Number.isNaN(date.getTime())) line(date.toLocaleString('en-PH', { timeZone: 'Asia/Manila' }));
  if (order.table_name) line(`${order.table_name}${order.guests ? ` - ${order.guests} guests` : ''}`);
  if (order.staff_name) line(`Served by ${order.staff_name}`);
  line('-'.repeat(32));
  for (const item of order.items) {
    pair(`${item.qty} x ${portionLabel(item)}`, money(item.qty * item.unit_price_cents));
    if (item.note) line(`Note: ${item.note}`);
    if (discount?.kind === 'shared' && item.discount_eligible_qty === 0) line('Full price - excluded from shared discount');
  }
  line('-'.repeat(32));
  if (order.discount_cents > 0) {
    pair('Subtotal', money(order.subtotal_cents));
    pair('Discount', `-${money(order.discount_cents)}`);
    if (discount?.label) line(discount.label);
    if (discount?.reason) line(discount.reason);
    if (discount?.kind === 'shared') line(`${discount.seniors + discount.pwd} of ${discount.diners} diners at ${discount.value / 100}%`);
  }
  if (order.tax_cents) pair('Tax', money(order.tax_cents));
  pair('TOTAL', money(order.total_cents));
  if (order.cash_tendered_cents != null) { pair('Cash', money(order.cash_tendered_cents)); pair('Change', money(order.change_cents ?? 0)); }
  else if (order.payment_method && order.payment_method !== 'cash') { pair('Paid by', PAYMENT_METHODS[order.payment_method] ?? order.payment_method); if (order.payment_reference) pair('Ref', order.payment_reference); }
  for (const f of config.footer || []) line(f);
  // BIR: this slip is not an official receipt. Split to fit 32 columns.
  if (!order.test) lines.push('', '   THIS DOCUMENT IS NOT VALID', '    FOR CLAIM OF INPUT TAX');
  const text = lines.join('\n');
  if (text.length > 16000) throw new Error('Receipt too long');
  // Initialize, select font A, normal size, left alignment. No cutter/drawer commands.
  return Buffer.concat([Buffer.from([27,64,27,77,0,29,33,0,27,97,0]), Buffer.from(text + '\n\n\n\n', 'ascii')]);
}

export function kitchenSlipBytes(order, station = order?.preparation_station ?? 'kitchen') {
  if (!order || !Array.isArray(order.items) || order.items.length > 200) throw new Error('Invalid kitchen slip');
  const lines = ['RaiRock Seafoods', '================================', 'KITCHEN ORDER', order.table_name || 'Takeout',
    `Order #${order.receipt_label ?? (order.station === 'barista' ? `B-${String(order.receipt_no).padStart(4, '0')}` : order.receipt_no ?? 'pending')}`];
  const date = new Date(order.created_at);
  if (!Number.isNaN(date.getTime())) lines.push(date.toLocaleString('en-PH', { timeZone: 'Asia/Manila' }));
  if (order.offline) lines.push('PROVISIONAL - SAVED OFFLINE');
  if (order.reprint) lines.push('REPRINT');
  if (order.late) lines.push('LATE - check for a till slip');
  if (order.banner) lines.push(`*** ${order.banner} ***`);
  lines.push('--------------------------------');
  for (const item of stationItems(order,station)) {
    if (!Number.isInteger(item.qty) || item.qty < 1 || item.qty > 99) throw new Error('Invalid kitchen quantity');
    lines.push(`${item.qty} x ${portionLabel(item)}`, '');
    if (item.note) lines.push(`Note: ${item.note}`);
  }
  lines.push('================================');
  const text = lines.flatMap(s => clean(s).match(/.{1,32}/g) || ['']).join('\n');
  if (text.length > 16000) throw new Error('Kitchen slip too long');
  return Buffer.concat([Buffer.from([27,64,27,77,0,29,33,0,27,97,0]), Buffer.from(text + '\n\n\n\n', 'ascii')]);
}

// An approved On the house order (see house-orders.js): what to make, nothing to pay.
export function houseSlipBytes(order, storeName = 'RaiRock Seafoods') {
  const rule = '='.repeat(32), centre = text => ' '.repeat(Math.max(0, Math.floor((32 - text.length) / 2))) + text;
  const lines = [centre(storeName), rule, centre('*** ON THE HOUSE ORDER ***'), centre(clean(order.table_name))];
  lines.push(`${order.label}${order.guests ? ` - ${order.guests} guest${order.guests === 1 ? '' : 's'}` : ''}`);
  lines.push(new Date(order.closed_at ?? order.requested_at).toLocaleString('en-PH', { timeZone: 'Asia/Manila' }));
  if (order.reprint) lines.push('REPRINT');
  if (order.requested_by) lines.push(`Cashier: ${order.requested_by}`);
  lines.push(rule);
  for (const item of order.items) { lines.push(`${item.qty} x ${portionLabel(item)}`); if (item.note) lines.push(`   Note: ${item.note}`); lines.push(''); }
  lines.push(rule, `TO PAY${'PHP 0.00'.padStart(26)}`);
  const approved = order.approvers.filter(a => a.decision === 'approve').map(a => a.name);
  if (approved.length) lines.push(`Approved by ${approved.join(' & ')}`);
  lines.push('', centre('NOT A SALE'), '   THIS DOCUMENT IS NOT VALID', '    FOR CLAIM OF INPUT TAX');
  const text = lines.flatMap(s => clean(s).match(/.{1,32}/g) || ['']).join('\n');
  return Buffer.concat([Buffer.from([27,64,27,77,0,29,33,0,27,97,0]), Buffer.from(text + '\n\n\n\n', 'ascii')]);
}

export function sendReceipt(bytes, printer) {
  return new Promise((resolve, reject) => {
    const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-File', fileURLToPath(new URL('./scripts/print-raw.ps1', import.meta.url)), '-PrinterName', printer], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    let error = '';
    const timer = setTimeout(() => { child.kill(); reject(new Error('Print submission timed out; check the printer before retrying.')); }, 20000);
    child.stdout.resume();
    child.stderr.on('data', data => { error += data; });
    child.on('error', e => { clearTimeout(timer); reject(e); });
    child.stdin.on('error', () => {});
    child.on('close', code => { clearTimeout(timer); code === 0 ? resolve() : reject(new Error(error || 'Print submission failed')); });
    child.stdin.end(bytes.toString('base64'));
  });
}

// Windows printer queues on this machine: the cashier's receipt printer, and optionally one each for the
// Kitchen tickets (KITCHEN_PRINTER).
export function localPrinters(env = process.env, platform = process.platform) {
  if (platform !== 'win32') return {};
  return Object.fromEntries([['receipt', env.RECEIPT_PRINTER], ['kitchen', env.KITCHEN_PRINTER]].filter(([, name]) => name));
}

export function registerReceiptPrinting(app, requireRole, config, db, { attachItems, send = sendReceipt, env = process.env, platform = process.platform, stationIntervalMs } = {}) {
  const local = localPrinters(env, platform);
  const printer = local.receipt ?? '';
  const token = env.PRINT_BRIDGE_TOKEN;
  if (token && token.length < 32) throw new Error('PRINT_BRIDGE_TOKEN must contain at least 32 characters');
  const cloud = token ? registerCloudPrinting(app, db, token) : null;
  // One job at a time per Windows queue.
  const queues = {};
  const submitLocal = (target, bytes) => (queues[target] = (queues[target] ?? Promise.resolve()).catch(() => {}).then(() => send(bytes, local[target])));
  const stationPrinters = {
    online: station => !!local[station] || !!cloud?.online(station),
    name: station => local[station] ?? (cloud?.online(station) ? `Laptop ${station} printer` : null),
    submit: async (station, bytes) => local[station] ? (await submitLocal(station, bytes), {}) : { jobId: cloud.enqueue(bytes, station) },
  };
  const stations = attachItems && (cloud || local.kitchen)
    ? registerStationPrinting({ db, attachItems, printers: stationPrinters, slipBytes: kitchenSlipBytes, intervalMs: stationIntervalMs })
    : null;
  const stationStatus = () => Object.fromEntries(PREP_STATIONS.map(s => [s, { available: !!stations && stationPrinters.online(s), name: stationPrinters.name(s), ...(stations?.status(s) ?? { failed: 0, error: null }) }]));
  app.get('/api/pos/printer', requireRole('pos', 'waiter'), (req, res) => res.json({ available: !!(printer || cloud), name: printer || (cloud ? 'Laptop receipt printer' : null), online: printer ? true : cloud?.online() ?? false, stations: stationStatus() }));
  // Station tablets ask whether the laptop prints their tickets, so they don't print them a second time.
  app.get('/api/kitchen/printer', requireRole('kitchen', 'admin'), (req, res) => {
    const station = PREP_STATIONS.includes(req.query.station) ? req.query.station : 'kitchen';
    // `now`: a tablet compares its tickets with this clock, not its own, which can be hours off.
    res.json({ ...stationStatus()[station], now: new Date().toISOString() });
  });
  // The till printed an order's kitchen slip itself, because no kitchen screen was connected (see slipBanner).
  app.post('/api/pos/slip-printed', requireRole('pos', 'waiter'), (req, res) => {
    const { id, revision, cancelled } = req.body ?? {};
    if (!Number.isInteger(id) || !Number.isInteger(revision) || revision < 0) return res.status(400).json({ error: 'Which slip printed?' });
    // A CANCELLED slip leaves no till slip out in the kitchen.
    db.prepare('UPDATE orders SET till_slip = ? WHERE id = ?').run(cancelled === true ? 0 : revision + 1, id);
    res.json({ ok: true });
  });
  app.post('/api/kitchen/printed', requireRole('kitchen', 'admin'), (req, res) => {
    const station = PREP_STATIONS.includes(req.body?.station) ? req.body.station : 'kitchen', tickets = Array.isArray(req.body?.tickets) ? req.body.tickets.slice(0, 200) : [];
    res.json({ noted: stations ? tickets.filter(t => stations.printedByTablet(station, t)).length : 0 });
  });
  app.post('/api/pos/station-print/:station/:action', requireRole('pos', 'waiter'), (req, res) => {
    const { station, action } = req.params;
    if (!stations || !PREP_STATIONS.includes(station) || !['retry', 'dismiss'].includes(action)) return res.status(404).json({ error: 'No laptop printer for that station' });
    if (stations[action](station) === false) return res.status(409).json({ error: `The ${station} printer’s laptop isn’t connected. Tell the ${station} about these orders, or start the laptop and retry.` });
    res.json(stationStatus()[station]);
  });
  app.get('/api/pos/print/:id', requireRole('pos', 'waiter'), (req, res) => {
    const job = cloud?.status(req.params.id);
    if (!job) return res.status(404).json({ error: 'Print job not found' });
    res.json(job);
  });
  app.post('/api/pos/print', requireRole('pos', 'waiter'), async (req, res) => {
    if (!printer && !cloud) return res.status(503).json({ error: 'Direct printing is not configured on this server.' });
    let bytes, slips = [];
    try {
      if (!req.body || typeof req.body !== 'object') throw new Error('Nothing to print');
      const parts = req.body.printParts ?? { receipt: true, slip: false };
      if (typeof parts.receipt !== 'boolean' || typeof parts.slip !== 'boolean' || (!parts.receipt && !parts.slip)) throw new Error('Choose a receipt or kitchen slip');
      if(parts.slipStations!=null&&(!Array.isArray(parts.slipStations)||parts.slipStations.length>PREP_STATIONS.length||new Set(parts.slipStations).size!==parts.slipStations.length||parts.slipStations.some(s=>!PREP_STATIONS.includes(s))))throw new Error('Only kitchen tickets can be printed');
      // A saved order's station tickets already print on that station's own laptop printer.
      const ownPrinter = s => !!stations && stationPrinters.online(s) && !req.body?.offline && !req.body?.test && Number.isInteger(req.body?.id);
      if (parts.slip) slips = (parts.slipStations??PREP_STATIONS).filter(s=>PREP_STATIONS.includes(s)&&!ownPrinter(s)&&stationItems(req.body,s).length);
      const documents = [
        ...(parts.receipt ? [receiptBytes(req.body, config(req.body?.station))] : []),
        ...slips.map(s=>kitchenSlipBytes(req.body,s)),
      ];
      if (!documents.length) return res.json({ submitted: true, stationPrinters: true, slips });
      bytes=Buffer.concat(documents.flatMap((document,n)=>n?[Buffer.from('\n- - - - tear here - - - -\n\n','ascii'),document]:[document]));
    }
    catch (e) { return res.status(400).json({ error: e.message }); }
    if (!printer && cloud) {
      try { return res.status(202).json({ queued: true, jobId: cloud.enqueue(bytes), slips }); }
      catch (e) { return res.status(503).json({ error: e.message }); }
    }
    // Receipts from several tablets wait their turn at the printer.
    try { await submitLocal('receipt', bytes); res.json({ submitted: true, slips }); }
    catch (e) { console.error('Receipt print failed:', e.message); res.status(502).json({ error: 'Print submission failed. Check the Windows print queue before retrying.' }); }
  });
  // For slips the server prints by itself: true when a receipt printer took it, false when there is none online.
  async function printReceiptBytes(bytes) {
    if (printer) { await submitLocal('receipt', bytes); return true; }
    if (cloud?.online()) { cloud.enqueue(bytes); return true; }
    return false;
  }
  // The kitchen's printer on the laptop, while it's there to print the tickets.
  const kitchenLaptop = () => { const s = stationStatus().kitchen; return s?.available ? { name: s.name } : null; };
  return { stations, printReceiptBytes, stationOnline: stationPrinters.online, kitchenLaptop };
}

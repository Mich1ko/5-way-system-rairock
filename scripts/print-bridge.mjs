import { sendReceipt } from '../receipt-printing.js';

const base = new URL(process.env.PRINT_SERVER_URL || 'http://invalid');
if (base.protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(base.hostname)) throw new Error('PRINT_SERVER_URL must use HTTPS');
if (!process.env.PRINT_BRIDGE_TOKEN || !process.env.RECEIPT_PRINTER) throw new Error('Set PRINT_BRIDGE_TOKEN and RECEIPT_PRINTER in .env.print-bridge');
if (process.platform !== 'win32') throw new Error('Run this helper on the Windows laptop connected to the printer');
// The cashier's receipt printer, plus an optional Kitchen ticket printer on this laptop.
const printers = Object.fromEntries([['receipt', process.env.RECEIPT_PRINTER], ['kitchen', process.env.KITCHEN_PRINTER]].filter(([, name]) => name));
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
async function post(path, body) {
  const response = await fetch(new URL(`/rairock/api/print-bridge/${path}`, base), {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(10000),
    headers: { Authorization: `Bearer ${process.env.PRINT_BRIDGE_TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body || {}),
  });
  if (!response.ok) throw Object.assign(new Error(`Print server returned ${response.status}`), { status: response.status });
  return response.json();
}
console.log(`Print helper started for ${base.origin} using ${Object.entries(printers).map(([target, name]) => `${target}: ${name}`).join(', ')}`);
// Each printer has its own loop: one that's out of paper or switched off never holds up the other.
async function run(target, printer) {
  let acknowledgement = null;
  while (true) {
    let printed = false;
    try {
      // Retry only the acknowledgement, never sending the receipt twice.
      if (acknowledgement) {
        try { await post(`jobs/${acknowledgement.id}`, { status: acknowledgement.status }); }
        // The server no longer wants it (the job is gone or already closed): asking again would block every later print.
        catch (e) { if (![400, 404, 409].includes(e.status)) throw e; console.error(`Job ${acknowledgement.id}: ${e.message}`); }
        acknowledgement = null;
      }
      const { job } = await post('next', { targets: [target] });
      if (job) {
        printed = true;
        let status = 'failed';
        try {
          const bytes = Buffer.from(job.payload, 'base64');
          if (bytes.length > 20000) throw new Error('Oversized print job');
          await sendReceipt(bytes, printer);
          status = 'submitted';
          console.log(`Job ${job.id} submitted to ${printer}`);
        } catch (e) { console.error(`Job ${job.id}: ${e.message}`); }
        acknowledgement = { id: job.id, status };
      }
    } catch (e) { console.error(`${target}: ${e.message}`); }
    // Ask again straight away while jobs are waiting.
    await pause(printed ? 200 : 2000);
  }
}
await Promise.all(Object.entries(printers).map(([target, name]) => run(target, name)));

import { sendReceipt } from '../receipt-printing.js';

const base = new URL(process.env.PRINT_SERVER_URL || 'http://invalid');
if (base.protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(base.hostname)) throw new Error('PRINT_SERVER_URL must use HTTPS');
if (!process.env.PRINT_BRIDGE_TOKEN || !process.env.RECEIPT_PRINTER) throw new Error('Set PRINT_BRIDGE_TOKEN and RECEIPT_PRINTER in .env.print-bridge');
if (process.platform !== 'win32') throw new Error('Run this helper on the Windows laptop connected to the printer');
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
async function post(path, body) {
  const response = await fetch(new URL(`/rairock/api/print-bridge/${path}`, base), {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(10000),
    headers: { Authorization: `Bearer ${process.env.PRINT_BRIDGE_TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body || {}),
  });
  if (!response.ok) throw new Error(`Print server returned ${response.status}`);
  return response.json();
}
console.log(`Print helper started for ${base.origin} using ${process.env.RECEIPT_PRINTER}`);
let acknowledgement = null;
while (true) {
  try {
    // Retry only the acknowledgement, never sending the receipt twice.
    if (acknowledgement) {
      await post(`jobs/${acknowledgement.id}`, { status: acknowledgement.status });
      acknowledgement = null;
    }
    const { job } = await post('next');
    if (job) {
      let status = 'failed';
      try {
        const bytes = Buffer.from(job.payload, 'base64');
        if (bytes.length > 20000) throw new Error('Oversized print job');
        await sendReceipt(bytes, process.env.RECEIPT_PRINTER);
        status = 'submitted';
        console.log(`Job ${job.id} submitted to Windows`);
      } catch (e) { console.error(`Job ${job.id}: ${e.message}`); }
      acknowledgement = { id: job.id, status };
    }
  } catch (e) { console.error(e.message); }
  await pause(2000);
}

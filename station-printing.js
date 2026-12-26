import { PREP_STATIONS, completionField, slipBanner, stationItems, ticketRevisionField } from './preparation.js';

// The laptop's Kitchen printer. The server watches the preparation tickets and prints each
// one once at its station: a new ticket, again marked ORDER CHANGED when its items change, and CANCELLED
// when a printed order is voided. Like the receipt queue, an uncertain print is never repeated by itself;
// the cashier sees it failed and retries after checking the paper.
const FRESH_MS = 30 * 60_000; // older unprinted tickets (printer was off) are not printed when it returns
const TICK_MS = 2000;

// A new ticket counts from when the order got here: one held up on a tablet is new to the kitchen all the same.
const ticketTime = (o, station) => (o[ticketRevisionField(station)] ? o.edited_at : o.received_at) ?? o.ordered_at ?? o.created_at;
const ticketKey = (o, station) => `order:${o.id}:${o[ticketRevisionField(station)] ?? 0}`;

export function registerStationPrinting({ db, attachItems, printers, slipBytes, intervalMs = TICK_MS }) {
  db.exec(`CREATE TABLE IF NOT EXISTS station_prints (
    station TEXT NOT NULL, key TEXT NOT NULL, order_id INTEGER NOT NULL, status TEXT NOT NULL,
    job_id TEXT, error TEXT, at INTEGER NOT NULL, PRIMARY KEY (station, key)
  )`);
  // A print that was being sent when the server stopped may or may not be on paper.
  db.prepare("UPDATE station_prints SET status='failed', error='Interrupted while printing. Check the printer.' WHERE status='sending'").run();
  db.prepare('DELETE FROM station_prints WHERE at < ?').run(Date.now() - 7 * 86_400_000);

  // Tickets that were open before a station printer was first set up are not printed.
  const since = station => {
    const key = `station_printer_since:${station}`;
    db.prepare('INSERT OR IGNORE INTO settings(key,value) VALUES (?,?)').run(key, new Date().toISOString());
    return db.prepare('SELECT value FROM settings WHERE key=?').get(key).value;
  };
  const forced = new Set(); // keys the cashier asked to retry, printed even when no longer fresh

  // Queued laptop-helper jobs resolve later; read their outcome from the queue.
  const effective = row => {
    if (row.status !== 'queued') return row.status;
    const job = row.job_id && db.prepare('SELECT status FROM print_jobs WHERE id=?').get(row.job_id);
    if (!job || job.status === 'submitted') return 'printed';
    if (job.status === 'expired') return 'expired'; // the helper never took it, so it's certainly not on paper
    return ['queued', 'claimed'].includes(job.status) ? 'sending' : 'failed';
  };
  const ledger = (station, key) => db.prepare('SELECT * FROM station_prints WHERE station=? AND key=?').get(station, key);
  // Printed, on its way, failed or dismissed. One the helper never took prints by itself once the helper is back.
  const handled = (station, key) => { const row = ledger(station, key); return !!row && effective(row) !== 'expired'; };
  // By this printer, or by the till while it was away (`till_slip`). One that failed may be on paper all the same.
  const wasPrinted = (station, id) => db.prepare('SELECT till_slip FROM orders WHERE id=?').get(id)?.till_slip > 0 || db.prepare("SELECT * FROM station_prints WHERE station=? AND order_id=? AND key NOT LIKE '%:void' AND key NOT LIKE '%:removed:%'").all(station, id).some(r => ['printed', 'failed', 'dismissed'].includes(effective(r)));

  // A ticket stops mattering once the kitchen closed it, or the order was called off before it printed.
  const outOfDate = (station, row) => {
    const o = db.prepare('SELECT * FROM orders WHERE id=?').get(row.order_id);
    if (!o || o[completionField(station)] || ['voided', 'cancelled'].includes(o.status)) return !!o && (!!o[completionField(station)] || !row.key.endsWith(':void'));
    // Its later version took its place.
    const latest = o.kitchen_removed_json ? `order:${o.id}:removed:${o[ticketRevisionField(station)] ?? 0}` : ticketKey(o, station);
    return row.key !== latest && handled(station, latest);
  };

  async function print(station, key, order, banner) {
    db.prepare('INSERT OR REPLACE INTO station_prints(station,key,order_id,status,at) VALUES (?,?,?,?,?)').run(station, key, order.id, 'sending', Date.now());
    forced.delete(key);
    try {
      const result = await printers.submit(station, slipBytes({ ...order, banner }, station));
      db.prepare('UPDATE station_prints SET status=?,job_id=?,error=NULL WHERE station=? AND key=?').run(result?.jobId ? 'queued' : 'printed', result?.jobId ?? null, station, key);
    } catch (e) {
      console.error(`${station} ticket print failed:`, e.message);
      db.prepare("UPDATE station_prints SET status='failed',error=? WHERE station=? AND key=?").run(String(e.message).slice(0, 200), station, key);
    }
  }

  async function tick() {
    for (const station of PREP_STATIONS) {
      if (!printers.online(station)) continue;
      const cutoff = new Date(Math.max(Date.parse(since(station)), Date.now() - FRESH_MS)).toISOString();
      const open = attachItems(db.prepare("SELECT * FROM orders WHERE status IN ('paid','open') AND kitchen_status IN ('new','preparing') ORDER BY id").all())
        .filter(o => !o[completionField(station)] && stationItems(o, station).length);
      for (const o of open) {
        const key = ticketKey(o, station);
        if (handled(station, key) || !forced.has(key) && (ticketTime(o, station) ?? '') < cutoff) continue;
        await print(station, key, o, slipBanner(o, station));
      }
      // A voided order is announced at the station only if its ticket was printed there.
      const voided = attachItems(db.prepare("SELECT * FROM orders WHERE status IN ('voided','cancelled') AND voided_at >= ? ORDER BY id").all(cutoff));
      for (const o of voided) {
        const key = `order:${o.id}:void`;
        if (handled(station, key) || o[completionField(station)] || !stationItems(o, station).length) continue;
        if (wasPrinted(station, o.id)) await print(station, key, o, 'CANCELLED');
      }
      // So is one that an edit left with nothing for the kitchen.
      const emptied = db.prepare("SELECT * FROM orders WHERE status IN ('paid','open') AND kitchen_removed_json IS NOT NULL AND kitchen_removed_at >= ? ORDER BY id").all(cutoff);
      for (const o of emptied) {
        const key = `order:${o.id}:removed:${o[ticketRevisionField(station)] ?? 0}`;
        if (!handled(station, key) && wasPrinted(station, o.id)) await print(station, key, { ...attachItems([o])[0], items: JSON.parse(o.kitchen_removed_json) }, 'CANCELLED');
      }
    }
  }

  // One pass at a time; a call during a pass waits for that pass.
  let running = null;
  const run = () => running ??= tick().catch(e => console.error('Station printing:', e.message)).finally(() => { running = null; });
  const timer = intervalMs ? setInterval(run, intervalMs) : null;
  timer?.unref?.();

  const failures = station => db.prepare("SELECT * FROM station_prints WHERE station=? AND status IN ('failed','queued') ORDER BY at").all(station)
    .filter(r => ['failed', 'expired'].includes(effective(r)) && !outOfDate(station, r));
  return {
    run,
    stop: () => timer && clearInterval(timer),
    status: station => ({ failed: failures(station).length, error: failures(station).at(-1)?.error ?? null }),
    // The kitchen tablet printed this one itself while the laptop was away: the laptop doesn't print it again.
    // `ticket` is the tablet's own name for it: order:<id>.<order's identifier>:<revision, void or removed>.
    printedByTablet(station, ticket) {
      const [, id, client, part] = /^order:(\d+)\.([\w-]*):(\d+|void|removed:\d+)$/.exec(typeof ticket === 'string' ? ticket : '') ?? [];
      const order = id && db.prepare('SELECT id, client_id FROM orders WHERE id=?').get(Number(id));
      if (!order || String(order.client_id ?? '').replace(/[^\w-]/g, '') !== client) return false;
      const key = `order:${id}:${part}`, row = ledger(station, key);
      if (row?.job_id) db.prepare("UPDATE print_jobs SET status='expired', payload='' WHERE id=? AND status='queued'").run(row.job_id);
      db.prepare("INSERT OR REPLACE INTO station_prints(station,key,order_id,status,at) VALUES (?,?,?,'printed',?)").run(station, key, order.id, Date.now());
      return true;
    },
    // After the cashier checked the paper: print the failed tickets that are still current. False while the printer is
    // away: they stay failed, and the till keeps saying so.
    retry(station) {
      if (!printers.online(station)) return false;
      for (const r of failures(station)) { db.prepare('DELETE FROM station_prints WHERE station=? AND key=?').run(station, r.key); forced.add(r.key); }
      void run();
      return true;
    },
    dismiss(station) {
      for (const r of failures(station)) db.prepare("UPDATE station_prints SET status='dismissed' WHERE station=? AND key=?").run(station, r.key);
    },
  };
}

import { PREP_STATIONS, completionField, stationItems, ticketRevisionField } from './preparation.js';

// The laptop's Kitchen and Barista printers. The server watches the preparation tickets and prints each
// one once at its station: a new ticket, again marked ORDER CHANGED when its items change, and CANCELLED
// when a printed order is voided. Like the receipt queue, an uncertain print is never repeated by itself;
// the cashier sees it failed and retries after checking the paper.
const FRESH_MS = 30 * 60_000; // older unprinted tickets (printer was off) are not printed when it returns
const TICK_MS = 2000;

const ticketTime = (o, station) => (o[ticketRevisionField(station)] ? o.edited_at : null) ?? o.ordered_at ?? o.created_at;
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
    return ['queued', 'claimed'].includes(job.status) ? 'sending' : 'failed';
  };
  const ledger = (station, key) => db.prepare('SELECT * FROM station_prints WHERE station=? AND key=?').get(station, key);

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
        if (ledger(station, key) || !forced.has(key) && (ticketTime(o, station) ?? '') < cutoff) continue;
        await print(station, key, o, o[ticketRevisionField(station)] ? 'ORDER CHANGED' : undefined);
      }
      // A voided order is announced at the station only if its ticket was printed there.
      const voided = attachItems(db.prepare("SELECT * FROM orders WHERE status IN ('voided','cancelled') AND voided_at >= ? ORDER BY id").all(cutoff));
      for (const o of voided) {
        const key = `order:${o.id}:void`;
        if (ledger(station, key) || !stationItems(o, station).length) continue;
        const printed = db.prepare("SELECT * FROM station_prints WHERE station=? AND order_id=? AND key<>?").all(station, o.id, key).some(r => effective(r) === 'printed');
        if (printed) await print(station, key, o, 'CANCELLED');
      }
    }
  }

  // One pass at a time; a call during a pass waits for that pass.
  let running = null;
  const run = () => running ??= tick().catch(e => console.error('Station printing:', e.message)).finally(() => { running = null; });
  const timer = intervalMs ? setInterval(run, intervalMs) : null;
  timer?.unref?.();

  const failures = station => db.prepare("SELECT * FROM station_prints WHERE station=? AND status IN ('failed','queued') ORDER BY at").all(station)
    .filter(r => effective(r) === 'failed');
  return {
    run,
    stop: () => timer && clearInterval(timer),
    status: station => ({ failed: failures(station).length, error: failures(station).at(-1)?.error ?? null }),
    // After the cashier checked the paper: print the failed tickets that are still current.
    retry(station) {
      for (const r of failures(station)) { db.prepare('DELETE FROM station_prints WHERE station=? AND key=?').run(station, r.key); forced.add(r.key); }
      void run();
    },
    dismiss(station) {
      for (const r of failures(station)) db.prepare("UPDATE station_prints SET status='dismissed' WHERE station=? AND key=?").run(station, r.key);
    },
  };
}

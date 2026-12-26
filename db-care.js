// Keeps the database quick as sales add up, and keeps a daily copy of it.
import fs from 'node:fs';
import path from 'node:path';

// The till's lists are asked for after every order. Without these the server read every order ever taken to find
// the few still open, a little slower each month. They only speed up reading; no data changes.
export function addIndexes(db) {
  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_orders_unpaid ON orders(station, created_at) WHERE status = 'open';
    CREATE INDEX IF NOT EXISTS idx_orders_kitchen ON orders(kitchen_status);
    CREATE INDEX IF NOT EXISTS idx_orders_seated ON orders(created_at, id) WHERE table_id IS NOT NULL AND billed_out_at IS NULL;
    CREATE INDEX IF NOT EXISTS idx_orders_station_done ON orders(station, kitchen_completed_at);
    CREATE INDEX IF NOT EXISTS idx_orders_station_day ON orders(station, created_at);
    CREATE INDEX IF NOT EXISTS idx_orders_ordered ON orders(COALESCE(ordered_at, created_at));
    CREATE INDEX IF NOT EXISTS idx_orders_voided ON orders(voided_at) WHERE voided_at IS NOT NULL;
    CREATE INDEX IF NOT EXISTS idx_activity_at ON activity_log(at);
    CREATE INDEX IF NOT EXISTS idx_inventory_log_kind ON inventory_log(kind, item_id, at);
    CREATE INDEX IF NOT EXISTS idx_inventory_operations_at ON inventory_operations(at);
  `);
}

// The server's answers to orders and payments are kept so that one sent twice counts once. A tablet asks again within
// minutes, at most days; after a month they would only fill the disk.
export function clearOldAnswers(db, now = Date.now()) {
  const before = new Date(now - 30 * 86_400_000).toISOString();
  db.prepare('DELETE FROM inventory_operations WHERE at < ?').run(before);
  db.prepare('DELETE FROM table_bill_payments WHERE created_at < ?').run(before);
}

// Why there is no daily copy, for the owner's dashboard; null while they're being made.
let problem = null;
export const backupProblem = () => problem;

const KEEP = 3;
// One whole copy of the database a day, in rairock-backups beside it; the newest few are kept. It stops well short of
// filling the disk, because a full disk would stop sales. Returns the file made, or null when there was nothing to do.
export function dailyBackup(db, dataDir, day, { freeBytes = () => { const s = fs.statfsSync(dataDir); return s.bavail * s.bsize; } } = {}) {
  const dir = path.join(dataDir, 'rairock-backups'), name = `daily-${day}.db`, file = path.join(dir, name), partial = `${file}.partial`;
  if (fs.existsSync(file)) return null;
  const size = fs.statSync(path.join(dataDir, 'rairock.db')).size;
  if (freeBytes() < size * 3 + 50 * 1024 * 1024) {
    console.warn('Daily copy skipped: not enough free disk space.');
    problem = 'The server’s disk is nearly full, so the daily copy of the sales was skipped. Give the server more disk space.';
    return null;
  }
  fs.mkdirSync(dir, { recursive: true });
  fs.rmSync(partial, { force: true });
  db.exec(`VACUUM INTO '${partial.replaceAll("'", "''")}'`); // a consistent copy, even mid-sale
  fs.renameSync(partial, file); // the real name only once it's complete
  problem = null;
  const old = fs.readdirSync(dir).filter((f) => /^daily-\d{4}-\d{2}-\d{2}\.db$/.test(f)).sort().slice(0, -KEEP);
  for (const f of old) fs.rmSync(path.join(dir, f), { force: true });
  return file;
}

// Looks once an hour: the day's copy is made at the first look between 3 and 9 in the morning, before service,
// or at any hour when the last copy is already two days old (a server that's switched off overnight).
export function backupDue(dataDir, now = new Date()) {
  const dir = path.join(dataDir, 'rairock-backups');
  const last = fs.existsSync(dir) ? fs.readdirSync(dir).map((f) => /^daily-(\d{4}-\d{2}-\d{2})\.db$/.exec(f)?.[1]).filter(Boolean).sort().at(-1) : null;
  const local = new Date(now.getTime() + 8 * 3_600_000), day = local.toISOString().slice(0, 10), hour = local.getUTCHours();
  if (last === day) return null;
  const age = last ? (Date.parse(day) - Date.parse(last)) / 86_400_000 : Infinity;
  return (hour >= 3 && hour < 9) || age >= 2 ? day : null;
}
export function startDailyBackups(db, dataDir) {
  const look = () => {
    try { const day = backupDue(dataDir); if (day) dailyBackup(db, dataDir, day); }
    catch (error) { console.error('Daily copy failed:', error.message); problem = `The daily copy of the sales couldn’t be made: ${error.message}`; }
    try { clearOldAnswers(db); } catch (error) { console.error('Clearing old answers failed:', error.message); }
  };
  setTimeout(look, 5 * 60_000).unref();
  setInterval(look, 60 * 60_000).unref();
}

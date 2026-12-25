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
  `);
}

const KEEP = 3;
// One whole copy of the database a day, in rairock-backups beside it; the newest few are kept. It stops well short of
// filling the disk, because a full disk would stop sales. Returns the file made, or null when there was nothing to do.
export function dailyBackup(db, dataDir, day, { freeBytes = () => { const s = fs.statfsSync(dataDir); return s.bavail * s.bsize; } } = {}) {
  const dir = path.join(dataDir, 'rairock-backups'), name = `daily-${day}.db`, file = path.join(dir, name), partial = `${file}.partial`;
  if (fs.existsSync(file)) return null;
  const size = fs.statSync(path.join(dataDir, 'rairock.db')).size;
  if (freeBytes() < size * 3 + 50 * 1024 * 1024) { console.warn('Daily copy skipped: not enough free disk space.'); return null; }
  fs.mkdirSync(dir, { recursive: true });
  fs.rmSync(partial, { force: true });
  db.exec(`VACUUM INTO '${partial.replaceAll("'", "''")}'`); // a consistent copy, even mid-sale
  fs.renameSync(partial, file); // the real name only once it's complete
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
    catch (error) { console.error('Daily copy failed:', error.message); }
  };
  setTimeout(look, 5 * 60_000).unref();
  setInterval(look, 60 * 60_000).unref();
}

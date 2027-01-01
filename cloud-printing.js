import { randomUUID, timingSafeEqual } from 'node:crypto';

// Printers the laptop helper can drive: the cashier's receipt printer and one per preparation station.
export const PRINT_TARGETS = ['receipt', 'kitchen'];

// Jobs are claimed once. Uncertain jobs are never automatically reprinted.
export function registerCloudPrinting(app, db, token) {
  db.exec(`CREATE TABLE IF NOT EXISTS print_jobs (
    id TEXT PRIMARY KEY, payload TEXT NOT NULL, status TEXT NOT NULL,
    created_at INTEGER NOT NULL, claimed_at INTEGER, finished_at INTEGER
  )`);
  if (!db.prepare('PRAGMA table_info(print_jobs)').all().some(c => c.name === 'target'))
    db.exec("ALTER TABLE print_jobs ADD COLUMN target TEXT NOT NULL DEFAULT 'receipt'");
  // When the helper last asked for work, per printer it reported. An older helper reports none and
  // only drives the receipt printer.
  const lastSeen = Object.fromEntries(PRINT_TARGETS.map(t => [t, 0])), startedAt = Date.now();
  // It asks every 2 seconds, but not while its printer is taking a job (up to 20).
  const online = (target = 'receipt') => Date.now() - (lastSeen[target] ?? 0) < 25000;
  // A job nobody took in time is given up, so the till hears about it instead of a receipt coming out much later.
  function sweep() {
    const now = Date.now(), expire = db.prepare("UPDATE print_jobs SET status='expired', payload='' WHERE status='queued' AND created_at < ? AND target = ?");
    for (const t of PRINT_TARGETS) expire.run(now - (now - Math.max(lastSeen[t], startedAt) > 30000 ? 30000 : 120000), t);
    db.prepare("UPDATE print_jobs SET status='unknown', payload='' WHERE status='claimed' AND claimed_at < ?").run(now - 60000);
  }
  setInterval(() => { try { sweep(); } catch { /* the database is closing */ } }, 5000).unref();
  const auth = (req, res, next) => {
    const provided = Buffer.from(req.get('authorization') || '');
    const expected = Buffer.from(`Bearer ${token}`);
    if (provided.length !== expected.length || !timingSafeEqual(provided, expected)) return res.status(401).json({ error: 'Printer authentication required' });
    next();
  };
  app.post('/api/print-bridge/next', auth, (req, res) => {
    const reported = Array.isArray(req.body?.targets) ? req.body.targets.filter(t => PRINT_TARGETS.includes(t)) : [];
    const targets = reported.length ? [...new Set(reported)] : ['receipt'];
    for (const t of targets) lastSeen[t] = Date.now();
    sweep();
    db.prepare("DELETE FROM print_jobs WHERE created_at < ?").run(Date.now() - 7 * 86400000);
    const job = db.prepare(`SELECT id,payload,target FROM print_jobs WHERE status='queued' AND target IN (${targets.map(() => '?').join(',')}) ORDER BY created_at LIMIT 1`).get(...targets);
    if (job) {
      const claimed = db.prepare("UPDATE print_jobs SET status='claimed',claimed_at=? WHERE id=? AND status='queued'").run(Date.now(), job.id);
      if (!claimed.changes) return res.json({ job: null });
    }
    res.set('Cache-Control', 'no-store').json({ job: job || null });
  });
  app.post('/api/print-bridge/jobs/:id', auth, (req, res) => {
    if (!['submitted', 'failed'].includes(req.body?.status)) return res.status(400).json({ error: 'Invalid status' });
    const result = db.prepare("UPDATE print_jobs SET status=?,payload='',finished_at=? WHERE id=? AND status IN ('claimed','unknown')").run(req.body.status, Date.now(), req.params.id);
    const previous = db.prepare('SELECT status FROM print_jobs WHERE id=?').get(req.params.id);
    if (!result.changes && previous?.status !== req.body.status) return res.status(409).json({ error: 'Job is not awaiting confirmation' });
    res.json({ ok: true });
  });
  return {
    online,
    enqueue(bytes, target = 'receipt') {
      if (!PRINT_TARGETS.includes(target)) throw new Error('Unknown printer');
      if (!online(target)) throw new Error(target === 'receipt' ? 'The laptop print helper is offline. Start it before printing.' : `The laptop ${target} printer is offline. Start the print helper.`);
      const pending = db.prepare("SELECT count(*) AS n FROM print_jobs WHERE status='queued' AND target=?").get(target).n;
      if (pending >= 50) throw new Error('The print queue is full. Check the laptop printer.');
      const id = randomUUID();
      db.prepare("INSERT INTO print_jobs(id,payload,status,created_at,target) VALUES (?,?,'queued',?,?)").run(id, bytes.toString('base64'), Date.now(), target);
      return id;
    },
    status(id) { return db.prepare('SELECT id,status FROM print_jobs WHERE id=?').get(id); },
  };
}

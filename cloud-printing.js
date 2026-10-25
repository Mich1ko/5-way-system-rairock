import { randomUUID, timingSafeEqual } from 'node:crypto';

// Jobs are claimed once. Uncertain jobs are never automatically reprinted.
export function registerCloudPrinting(app, db, token) {
  db.exec(`CREATE TABLE IF NOT EXISTS print_jobs (
    id TEXT PRIMARY KEY, payload TEXT NOT NULL, status TEXT NOT NULL,
    created_at INTEGER NOT NULL, claimed_at INTEGER, finished_at INTEGER
  )`);
  let lastSeen = 0;
  const online = () => Date.now() - lastSeen < 15000;
  const auth = (req, res, next) => {
    const provided = Buffer.from(req.get('authorization') || '');
    const expected = Buffer.from(`Bearer ${token}`);
    if (provided.length !== expected.length || !timingSafeEqual(provided, expected)) return res.status(401).json({ error: 'Printer authentication required' });
    next();
  };
  app.post('/api/print-bridge/next', auth, (req, res) => {
    lastSeen = Date.now();
    db.prepare("UPDATE print_jobs SET status='expired', payload='' WHERE status='queued' AND created_at < ?").run(Date.now() - 120000);
    db.prepare("UPDATE print_jobs SET status='unknown', payload='' WHERE status='claimed' AND claimed_at < ?").run(Date.now() - 60000);
    db.prepare("DELETE FROM print_jobs WHERE created_at < ?").run(Date.now() - 7 * 86400000);
    const job = db.prepare("SELECT id,payload FROM print_jobs WHERE status='queued' ORDER BY created_at LIMIT 1").get();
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
    enqueue(bytes) {
      if (!online()) throw new Error('The laptop print helper is offline. Start it before printing.');
      const pending = db.prepare("SELECT count(*) AS n FROM print_jobs WHERE status='queued'").get().n;
      if (pending >= 50) throw new Error('The print queue is full. Check the laptop printer.');
      const id = randomUUID();
      db.prepare("INSERT INTO print_jobs(id,payload,status,created_at) VALUES (?,?,'queued',?)").run(id, bytes.toString('base64'), Date.now());
      return id;
    },
    status(id) { return db.prepare('SELECT id,status FROM print_jobs WHERE id=?').get(id); },
  };
}

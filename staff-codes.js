import crypto from 'node:crypto';

// Personal staff codes. The owner gives each cashier, waiter and inventory inspector a code of 4–6 digits.
// Codes are unique, so the code alone says who it is, and only a hash is stored. Once at least one person
// in a position has a code, that position's key actions need one, and the person is recorded on what they did:
//   cashier (pos):        ringing up, changing or voiding an order, and every bill out / payment
//   waiter:               every order sent and every bill request
//   inspector (inventory): every stock change, count and reorder level
//   cashier editing stock from the till: always, even before anyone has a code
// The tablet sends the code in the X-Staff-Code header, so a retried request keeps the same body.
export const CODED_ROLES = ['pos', 'waiter', 'inventory'];
export const isCode = (code) => typeof code === 'string' && /^\d{4,6}$/.test(code);

const RULES = [
  { method: 'POST', path: /^\/api\/tables\/\d+\/(pay-bill|bill-out)$/, role: 'pos', action: 'bill out' },
  { method: 'POST', path: /^\/api\/(pos\/pay-completed|orders\/\d+\/settle)$/, role: 'pos', action: 'take payment' },
  { method: 'POST', path: /^\/api\/orders$/, role: 'pos', action: 'ring up an order' },
  { method: 'PATCH', path: /^\/api\/orders\/\d+$/, role: 'pos', action: 'change an order' },
  { method: 'POST', path: /^\/api\/orders\/\d+\/void$/, role: 'pos', action: 'void an order' },
  { method: 'POST', path: /^\/api\/orders$/, role: 'waiter', action: 'send an order' },
  { method: 'POST', path: /^\/api\/tables\/\d+\/request-bill$/, role: 'waiter', action: 'ask for the bill' },
  { method: 'POST', path: /^\/api\/inventory\/(\d+\/stock|\d+\/threshold|counts)$/, role: 'inventory', action: 'change stock' },
  { method: 'POST', path: /^\/api\/inventory\/(\d+\/stock|\d+\/threshold|counts)$/, role: 'pos', action: 'change stock', always: true },
];

// What the cashier's Stock tab may open under /api/inventory. Menu stock links and new items stay with
// the inspector and the owner.
const CASHIER_STOCK = [
  { method: 'GET', path: /^\/api\/inventory(\/(catalog|sheet|history))?$/ },
  { method: 'POST', path: /^\/api\/inventory\/(\d+\/stock|\d+\/threshold|counts)$/ },
];

export function registerStaffCodes({ app, db, readSession, requestScreen, safeEqual, logActivity, getSetting, setSetting, requireRole, ROLE_LABEL }) {
  const columns = new Set(db.prepare('PRAGMA table_info(staff)').all().map((c) => c.name));
  if (!columns.has('code_hash')) db.exec('ALTER TABLE staff ADD COLUMN code_hash TEXT');

  const hash = (code) => { const salt = crypto.randomBytes(16).toString('hex'); return `scrypt:${salt}:${crypto.scryptSync(code, salt, 64).toString('hex')}`; };
  const matches = (code, stored) => {
    const [scheme, salt, expected] = String(stored).split(':');
    return scheme === 'scrypt' && !!salt && !!expected && safeEqual(crypto.scryptSync(code, salt, 64).toString('hex'), expected);
  };
  const withCodes = (exceptId = 0) => db.prepare('SELECT id, name, role, code_hash FROM staff WHERE active = 1 AND code_hash IS NOT NULL AND id != ?').all(exceptId);
  const staffByCode = (code, role) => {
    if (!isCode(code)) return null;
    const found = withCodes().find((s) => s.role === role && matches(code, s.code_hash));
    return found ? { id: found.id, name: found.name, role: found.role } : null;
  };
  const codeTaken = (code, exceptId = 0) => withCodes(exceptId).some((s) => matches(code, s.code_hash));
  const codeRequired = (role) => !!db.prepare('SELECT 1 FROM staff WHERE active = 1 AND code_hash IS NOT NULL AND role = ?').get(role);
  const lastUsers = () => Object.fromEntries(CODED_ROLES.map((role) => {
    try { return [role, JSON.parse(getSetting(`last_user_${role}`, 'null'))]; } catch { return [role, null]; }
  }));
  const rememberUser = (role, staff, action) => setSetting(`last_user_${role}`, JSON.stringify({ name: staff.name, action, at: new Date().toISOString() }));

  // Wrong codes are slowed down like PINs: 8 in a row from one address locks codes for 5 minutes.
  const failures = new Map();
  function checkCode(req, code, role) {
    const key = `${req.store}|${req.ip}`, failure = failures.get(key);
    if (failure?.lockedUntil > Date.now()) return { error: 'Too many wrong codes. Try again in a few minutes.' };
    const staff = staffByCode(code, role);
    if (!staff) {
      if (code) { const count = (failure?.count ?? 0) + 1; failures.set(key, count >= 8 ? { count: 0, lockedUntil: Date.now() + 5 * 60_000 } : { count }); }
      return { error: code ? 'That staff code isn’t right' : null };
    }
    failures.delete(key);
    return { staff };
  }
  const codeOf = (req) => String(req.get('X-Staff-Code') ?? req.body?.staffCode ?? '').trim();

  // Runs before the routes. The owner never types a code.
  app.use((req, res, next) => {
    if (!req.path.startsWith('/api/')) return next();
    const session = readSession(req.headers.cookie, requestScreen(req));
    if (!session || session.role === 'admin') return next();
    if (session.role === 'pos' && req.path.startsWith('/api/inventory') && !CASHIER_STOCK.some((r) => r.method === req.method && r.path.test(req.path))) {
      return res.status(403).json({ error: 'The cashier’s Stock tab can count and record stock only. Ask the owner or the inventory inspector.' });
    }
    const rule = RULES.find((r) => r.method === req.method && r.path.test(req.path) && r.role === session.role);
    if (!rule || (!rule.always && !codeRequired(rule.role))) return next();
    const { staff, error } = checkCode(req, codeOf(req), rule.role);
    if (!staff) {
      const message = error ?? (codeRequired(rule.role) ? `Enter your staff code to ${rule.action}` : 'You need a staff code for this. Ask the owner to give you one.');
      return res.status(403).json({ error: message, needsCode: true, action: rule.action });
    }
    req.codeStaff = staff;
    res.on('finish', () => { if (res.statusCode < 400) rememberUser(rule.role, staff, rule.action); });
    next();
  });

  // Each screen asks whether it needs codes, and can check one (the cashier's Stock tab opens with one).
  const screens = requireRole('pos', 'waiter', 'inventory');
  app.get('/api/staff-codes', screens, (req, res) => res.json({ required: codeRequired(req.role) }));
  app.post('/api/staff-codes/check', screens, (req, res) => {
    const { staff, error } = checkCode(req, String(req.body?.code ?? ''), req.role);
    if (staff) return res.json({ name: staff.name });
    // No needsCode here: the screen asking already shows its own code box.
    res.status(403).json({ error: error ?? (codeRequired(req.role) ? 'Enter your staff code' : 'You need a staff code for this. Ask the owner to give you one.') });
  });

  // Owner: rename someone or move them to another position. A code only opens what its owner's
  // current position allows; a kitchen code opens nothing.
  const POSITIONS = ['pos', 'waiter', 'kitchen', 'inventory'];
  app.patch('/api/admin/staff/:id', requireRole('admin'), (req, res) => {
    const staff = db.prepare('SELECT * FROM staff WHERE id = ? AND active = 1').get(Number(req.params.id));
    if (!staff) return res.status(404).json({ error: 'Staff member not found' });
    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : staff.name;
    const role = req.body?.role ?? staff.role;
    if (!name || name.length > 40) return res.status(400).json({ error: 'Name must be 1–40 characters' });
    if (!POSITIONS.includes(role)) return res.status(400).json({ error: 'Choose cashier, waiter, kitchen or inventory' });
    if (db.prepare('SELECT 1 FROM staff WHERE lower(name) = lower(?) AND active = 1 AND id != ?').get(name, staff.id)) {
      return res.status(400).json({ error: `${name} is already on the staff list` });
    }
    db.prepare('UPDATE staff SET name = ?, role = ? WHERE id = ?').run(name, role, staff.id);
    if (role !== staff.role) db.prepare('UPDATE passkeys SET role = ? WHERE staff_id = ?').run(role, staff.id);
    if (name !== staff.name || role !== staff.role) logActivity(req, 'staff.edited', `${staff.name} (${ROLE_LABEL[staff.role]}) → ${name} (${ROLE_LABEL[role]})`);
    res.json({ id: staff.id, name, role });
  });

  // Owner: set (or clear, with an empty code) a person's staff code.
  app.post('/api/admin/staff/:id/staff-code', requireRole('admin'), (req, res) => {
    const staff = db.prepare('SELECT * FROM staff WHERE id = ? AND active = 1').get(Number(req.params.id));
    if (!staff) return res.status(404).json({ error: 'Staff member not found' });
    const code = req.body?.code ? String(req.body.code) : null;
    if (code && !isCode(code)) return res.status(400).json({ error: 'A staff code is 4 to 6 digits' });
    if (code && codeTaken(code, staff.id)) return res.status(400).json({ error: 'Someone already has that code. Choose another.' });
    db.prepare('UPDATE staff SET code_hash = ? WHERE id = ?').run(code ? hash(code) : null, staff.id);
    logActivity(req, 'staff.code', `${code ? 'Set' : 'Cleared'} ${staff.name}'s staff code`);
    res.json({ ok: true, has_code: !!code });
  });

  return { hash, isCode, codeTaken, lastUsers };
}

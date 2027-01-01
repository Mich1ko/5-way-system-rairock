import crypto from 'node:crypto';
import { promisify } from 'node:util';
import { CAPS, HAS_ROLE, hashSecret, limitsOf, matchesHash, openCode, readLimits, readRoles, sealCode, ROLE_NAME, roleNames, rolesOf, STAFF_ROLES } from './staff-access.js';

// Personal staff codes. The owner gives each person a code of 4–6 digits. Codes are unique, so the code alone says
// who it is. Codes are checked against a hash; a locked copy (code_sealed) lets an owner look one up, and nobody else.
// Once at least one person on a screen has a code, that screen's key actions need one, and the person is recorded on
// what they did:
//   cashier (pos):         ringing up, changing or voiding an order, bill out / payment, tables, ending the shift
//   waiter:                every order sent, bill request, table move and join
//   inspector (inventory): every stock change, count and reorder level
// Always, even before anyone has a code: the cashier editing stock, what a dish uses or the menu, and anyone adding
// or removing a stock item.
// The tablet sends the code in the X-Staff-Code header, so a retried request keeps the same body.
export const CODED_ROLES = ['pos', 'waiter', 'inventory'];
export const isCode = (code) => typeof code === 'string' && /^\d{4,6}$/.test(code);

// `cap` is the permission (see staff-access.js) the owner can take away from one person.
const STOCK = /^\/api\/inventory\/([^/]+\/(stock|threshold|cost|pieces)|pieces\/[^/]+\/remove|counts)$/;
const RULES = [
  { method: 'POST', path: /^\/api\/tables\/[^/]+\/(pay-bill|bill-out)$/, role: 'pos', action: 'bill out', cap: 'pay' },
  { method: 'POST', path: /^\/api\/(pos\/pay-completed|orders\/[^/]+\/settle)$/, role: 'pos', action: 'take payment', cap: 'pay' },
  { method: 'POST', path: /^\/api\/orders$/, role: 'pos', action: 'ring up an order', cap: 'order' },
  { method: 'PATCH', path: /^\/api\/orders\/[^/]+$/, role: 'pos', action: 'change an order', cap: 'order' },
  { method: 'POST', path: /^\/api\/orders\/[^/]+\/void$/, role: 'pos', action: 'void an order', cap: 'order' },
  { method: 'POST', path: /^\/api\/house-orders$/, role: 'pos', action: 'ask for an on the house order', cap: 'order' },
  { method: 'POST', path: /^\/api\/orders$/, role: 'waiter', action: 'send an order', cap: 'order' },
  { method: 'POST', path: /^\/api\/tables\/[^/]+\/request-bill$/, role: 'waiter', action: 'ask for the bill', cap: 'bill' },
  { method: 'POST', path: /^\/api\/tables\/[^/]+\/move$/, role: 'pos', action: 'move a table', cap: 'move' },
  { method: 'POST', path: /^\/api\/tables\/[^/]+\/move$/, role: 'waiter', action: 'ask to move a table', cap: 'move' },
  { method: 'POST', path: /^\/api\/tables\/[^/]+\/(join|unjoin)$/, role: 'pos', action: 'join tables', cap: 'move' },
  { method: 'POST', path: /^\/api\/tables\/[^/]+\/(join|unjoin)$/, role: 'waiter', action: 'join tables', cap: 'move' },
  { method: 'POST', path: /^\/api\/requests\/move\/[^/]+\/(approve|reject)$/, role: 'pos', action: 'approve a waiter request', cap: 'approve' },
  { method: 'POST', path: /^\/api\/pos\/shifts\/end$/, role: 'pos', action: 'end the shift', cap: 'pay' },
  { method: 'POST', path: /^\/api\/pos\/menu\/(items|[^/]+\/price)$/, role: 'pos', action: 'change the menu', cap: 'menu', always: true },
  { method: 'POST', path: STOCK, role: 'inventory', action: 'change stock', cap: 'stock' },
  { method: 'POST', path: STOCK, role: 'pos', action: 'change stock', cap: 'stock', always: true },
  ...['pos', 'inventory'].flatMap((role) => [
    { method: 'POST', path: /^\/api\/inventory\/items$/, role, action: 'add an inventory item', cap: 'stock', always: true },
    { method: 'DELETE', path: /^\/api\/inventory\/[^/]+$/, role, action: 'remove an inventory item', cap: 'stock', always: true },
  ]),
  { method: 'PUT', path: /^\/api\/inventory\/(recipes|prep)\/[^/]+$/, role: 'pos', action: 'change what a dish uses', cap: 'stock', always: true },
  { method: 'POST', path: /^\/api\/inventory\/weighed-links$/, role: 'pos', action: 'change what a dish uses', cap: 'stock', always: true },
  { method: 'PUT', path: /^\/api\/inventory\/(recipes|prep)\/[^/]+$/, role: 'inventory', action: 'change what a dish uses', cap: 'stock' },
  { method: 'POST', path: /^\/api\/inventory\/weighed-links$/, role: 'inventory', action: 'change what a dish uses', cap: 'stock' },
];

export function registerStaffCodes({ app, db, secret, readSession, requestScreen, logActivity, getSetting, setSetting, requireRole, storeBroadcast, localDate, receiptLabel }) {
  const withCodes = (exceptId = 0) => db.prepare('SELECT id, name, role, roles, limits, admin_role, code_hash, code_sealed FROM staff WHERE active = 1 AND code_hash IS NOT NULL AND id != ?').all(exceptId);
  // Checking a hash is slow on purpose. A code that was right before is remembered in memory (scrambled with a key
  // that lives only as long as the server), so a busy till doesn't wait on every order.
  // A code that matched nobody is remembered too, until anyone's code changes.
  const memoryKey = crypto.randomBytes(32), known = new Map(); // scrambled code -> { hash } or, for nobody's, { among }
  const scramble = (text) => crypto.createHmac('sha256', memoryKey).update(text).digest('hex');
  const everyone = (people) => scramble(people.map((s) => `${s.id} ${s.code_hash}`).join('\n'));
  // The person, null for a code known to be nobody's, or undefined when it still has to be worked out.
  function remembered(code, people) {
    const hit = known.get(scramble(code));
    return hit && (people.find((s) => s.code_hash === hit.hash) ?? (hit.among === everyone(people) ? null : undefined));
  }
  function remember(code, people, found) {
    if (known.size >= 500) known.clear();
    known.set(scramble(code), found ? { hash: found.code_hash } : { among: everyone(people) });
  }
  function whose(code) {
    if (!isCode(code)) return null;
    const people = withCodes();
    let found = remembered(code, people);
    if (found === undefined) { found = people.find((s) => matchesHash(code, s.code_hash)) ?? null; remember(code, people, found); }
    if (!found) return null;
    // A code set before owners could look codes up (or under another SESSION_SECRET) can be looked up once it's used.
    if (openCode(found.code_sealed, found.id, secret) !== code) db.prepare('UPDATE staff SET code_sealed = ? WHERE id = ?').run(sealCode(code, found.id, secret), found.id);
    // An Owner account's code opens every screen.
    const owner = found.admin_role === 'owner', roles = owner ? [...STAFF_ROLES] : rolesOf(found);
    return { id: found.id, name: found.name, role: roles[0], roles, limits: owner ? [] : limitsOf(found) };
  }
  // Works a new code out beside the server's other work, one at a time, so a wrong code typed on one tablet doesn't hold
  // up everyone else's. The checks after it find the answer remembered. `pointless` says it's no longer worth it.
  const scrypt = promisify(crypto.scrypt);
  let working = Promise.resolve();
  function warm(code, pointless = () => false) {
    if (!isCode(code) || remembered(code, withCodes()) !== undefined) return Promise.resolve();
    const job = working.then(async () => {
      const people = withCodes();
      if (pointless() || remembered(code, people) !== undefined) return;
      let found = null;
      for (const s of people) {
        const [scheme, salt, expected] = String(s.code_hash).split(':');
        if (scheme !== 'scrypt' || !salt || !expected) continue;
        const actual = await scrypt(code, salt, 64), wanted = Buffer.from(expected, 'hex');
        if (actual.length === wanted.length && crypto.timingSafeEqual(actual, wanted)) { found = s; break; }
      }
      remember(code, people, found);
    });
    working = job.catch(() => {});
    return job;
  }
  const codeTaken = (code, exceptId = 0) => withCodes(exceptId).some((s) => matchesHash(code, s.code_hash));
  const codeRequired = (role) => !!db.prepare(`SELECT 1 FROM staff WHERE active = 1 AND code_hash IS NOT NULL AND ${HAS_ROLE}`).get(role);
  const setCode = (id, code) => db.prepare('UPDATE staff SET code_hash = ?, code_sealed = ? WHERE id = ?').run(code ? hashSecret(code) : null, code ? sealCode(code, id, secret) : null, id);
  const lastUsers = () => Object.fromEntries(CODED_ROLES.map((role) => {
    try { return [role, JSON.parse(getSetting(`last_user_${role}`, 'null'))]; } catch { return [role, null]; }
  }));
  const rememberUser = (role, staff, action) => setSetting(`last_user_${role}`, JSON.stringify({ name: staff.name, action, at: new Date().toISOString() }));

  function logPin(screen, staff, action, result, orderId = null, detail = null) {
    const now = new Date();
    db.prepare('INSERT INTO pin_log (at, business_date, staff_id, staff_name, staff_role, screen, action, result, order_id, detail) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(now.toISOString(), localDate(now), staff?.id ?? null, staff?.name ?? null, staff?.role ?? null, screen, action, result, orderId, detail);
    storeBroadcast('admin').emit('pin.used');
  }

  // Wrong codes are slowed down like PINs: 8 in a row on one tablet lock codes on it for 5 minutes. The restaurant's
  // tablets share one internet address, so the others keep working; only 40 wrong codes in 5 minutes from that address
  // (someone guessing from many logins) lock them all.
  const LOCK_MS = 5 * 60_000, failures = new Map();
  const lockKeys = (req, device) => { const address = `${req.store}|${req.ip}`; return [`${address}|${device}`, address]; };
  const lockedOut = (req, device) => lockKeys(req, device).some((k) => failures.get(k)?.lockedUntil > Date.now());
  function checkCode(req, code, role, action, device) {
    const [key, address] = lockKeys(req, device), now = Date.now();
    const failure = failures.get(key), shared = failures.get(address);
    if (lockedOut(req, device)) return { error: 'Too many wrong codes. Try again in a few minutes.' };
    if (!code) return { error: null };
    // The person whose code this is, if they may use this screen.
    const other = whose(code), staff = other?.roles.includes(role) ? { ...other, role } : null;
    if (!staff) {
      if (failures.size > 500) for (const [k, f] of failures) if (now - f.since > LOCK_MS) failures.delete(k);
      const add = (k, f, limit) => { const count = (f?.count ?? 0) + 1; failures.set(k, count >= limit ? { count: 0, since: now, lockedUntil: now + LOCK_MS } : { count, since: f?.since ?? now }); };
      add(key, failure, 8);
      add(address, shared && now - shared.since < LOCK_MS ? shared : null, 40);
      // Written just after the request: a refused sale rolls back its own writes, and the history keeps the attempt.
      setImmediate(() => logPin(role, other, action, other ? 'denied' : 'wrong'));
      return { error: other ? `That code is ${other.name}’s (${roleNames(other.roles) || 'no screen'}). Only a ${ROLE_NAME[role].toLowerCase()}’s own staff code works here.` : 'That staff code isn’t right' };
    }
    failures.delete(key);
    return { staff };
  }
  const codeOf = (req) => String(req.get('X-Staff-Code') ?? req.body?.staffCode ?? '').trim();

  // Runs before the routes. The owner never types a code.
  app.use((req, res, next) => {
    if (!req.path.toLowerCase().startsWith('/api/')) return next();
    const session = readSession(req.headers.cookie, requestScreen(req)), code = codeOf(req);
    // From here to the answer nothing waits: an order is saved in one go (see inventory-service.js).
    if (!session || session.role === 'admin' || !isCode(code)) return gate(req, res, session, next);
    warm(code, () => lockedOut(req, session.key)).then(() => gate(req, res, session, next)).catch(next);
  });
  // requireRole asks again when a route turns out to use another of the device's logins (see server.js).
  function gate(req, res, session, next) {
    req.codeRole = session?.role ?? null;
    req.codeStaff = null;
    if (!session || session.role === 'admin') return next();
    // Routes ignore capitals and a closing slash, so the rules do too.
    const path = `${req.baseUrl}${req.path}`.toLowerCase().replace(/\/+$/, '');
    const rule = RULES.find((r) => r.method === req.method && r.path.test(path) && r.role === session.role);
    if (!rule) return next();
    // A counter sale is paid as it's rung up, so it needs the payment permission too. So does changing or voiding a
    // receipt that's already paid: money is given back or collected.
    const receipt = rule.role === 'pos' && /^\/api\/orders\/([^/]+)(\/void)?$/.exec(path);
    const paid = !!receipt && db.prepare('SELECT status FROM orders WHERE id = ?').get(Number(receipt[1]))?.status === 'paid';
    const caps = paid || rule.role === 'pos' && path === '/api/orders' && req.body?.deferredPayment !== true ? [rule.cap, 'pay'] : [rule.cap];
    const notAllowed = (person, limits) => {
      const denied = caps.find((c) => limits.includes(c));
      if (!denied) return null;
      setImmediate(() => logPin(rule.role, person, rule.action, 'denied', null, `Not allowed: ${CAPS[denied]}`));
      return `${person.name} isn’t allowed to ${denied === 'pay' && rule.cap !== 'pay' ? paid ? 'change or void a paid receipt' : 'take payment' : rule.action}. Ask the owner, or someone who may.`;
    };
    if (!rule.always && !codeRequired(rule.role)) {
      // No codes in use on this screen. Someone signed in as themselves still keeps to what the owner lets them do.
      const own = session.staff, message = own && own.admin_role !== 'owner' ? notAllowed({ id: own.id, name: own.name, role: rule.role }, limitsOf(own)) : null;
      return message ? res.status(403).json({ error: message }) : next();
    }
    const { staff, error } = checkCode(req, codeOf(req), rule.role, rule.action, session.key);
    const refuse = (message) => res.status(403).json({ error: message, needsCode: true, action: rule.action });
    if (!staff) return refuse(error ?? (codeRequired(rule.role) ? `Enter your staff code to ${rule.action}` : 'You need a staff code for this. Ask the owner to give you one.'));
    const message = notAllowed(staff, staff.limits);
    if (message) return refuse(message);
    req.codeStaff = { id: staff.id, name: staff.name, role: staff.role };
    // The route can say what was done (res.locals.codeDetail, res.locals.codeOrderId) for the PIN history.
    res.on('finish', () => {
      if (res.statusCode >= 400) return;
      rememberUser(rule.role, staff, rule.action);
      logPin(rule.role, staff, rule.action, 'ok', res.locals.codeOrderId ?? null, res.locals.codeDetail ?? null);
    });
    next();
  }

  // Each screen asks whether it needs codes, and can check one (the cashier's Stock tab opens with one).
  const screens = requireRole('pos', 'waiter', 'inventory');
  app.get('/api/staff-codes', screens, (req, res) => res.json({ required: codeRequired(req.role) }));
  app.post('/api/staff-codes/check', screens, (req, res, next) => {
    const code = typeof req.body?.code === 'string' ? req.body.code : '', device = readSession(req.headers.cookie, req.role)?.key;
    warm(code, () => lockedOut(req, device)).then(() => {
      const { staff, error } = checkCode(req, code, req.role, 'check', device);
      if (staff) return res.json({ name: staff.name });
      // No needsCode here: the screen asking already shows its own code box.
      res.status(403).json({ error: error ?? (codeRequired(req.role) ? 'Enter your staff code' : 'You need a staff code for this. Ask the owner to give you one.') });
    }).catch(next);
  });

  // Someone with an admin account is managed by the main owner login only: otherwise a manager who may edit staff
  // could take over or remove an owner.
  const protectedAccount = (req, res, staff) => {
    if (!staff.admin_role || !req.staff) return false;
    res.status(403).json({ error: `${staff.name} has an admin account. Only the main owner login can change them.` });
    return true;
  };

  // Owner: rename someone, change their screens or what they may do. Their code stays unless changed separately.
  app.patch('/api/admin/staff/:id', requireRole('admin'), (req, res) => {
    const staff = db.prepare('SELECT * FROM staff WHERE id = ? AND active = 1').get(Number(req.params.id));
    if (!staff) return res.status(404).json({ error: 'Staff member not found' });
    if (protectedAccount(req, res, staff)) return;
    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : staff.name;
    if (!name || name.length > 40) return res.status(400).json({ error: 'Name must be 1–40 characters' });
    const picked = readRoles(req.body?.roles ?? req.body?.role ?? rolesOf(staff)), limited = readLimits(req.body?.limits ?? limitsOf(staff));
    if (picked.error || limited.error) return res.status(400).json({ error: picked.error ?? limited.error });
    if (db.prepare('SELECT 1 FROM staff WHERE lower(name) = lower(?) AND active = 1 AND id != ?').get(name, staff.id)) {
      return res.status(400).json({ error: `${name} is already on the staff list` });
    }
    const { roles } = picked, { limits } = limited;
    db.prepare('UPDATE staff SET name = ?, role = ?, roles = ?, limits = ? WHERE id = ?').run(name, roles[0], roles.join(','), JSON.stringify(limits), staff.id);
    db.prepare('UPDATE passkeys SET role = ? WHERE staff_id = ?').run(roles[0], staff.id);
    const was = `${staff.name} (${roleNames(rolesOf(staff))})`, now = `${name} (${roleNames(roles)})`;
    if (was !== now) logActivity(req, 'staff.edited', `${was} → ${now}`);
    if (JSON.stringify(limitsOf(staff)) !== JSON.stringify(limits)) logActivity(req, 'staff.edited', `${name} may not: ${limits.map((c) => CAPS[c].toLowerCase()).join('; ') || 'no limits'}`);
    res.json({ id: staff.id, name, role: roles[0], roles, limits });
  });

  // Owner: set (or clear, with an empty code) a person's staff code.
  app.post('/api/admin/staff/:id/staff-code', requireRole('admin'), (req, res) => {
    const staff = db.prepare('SELECT * FROM staff WHERE id = ? AND active = 1').get(Number(req.params.id));
    if (!staff) return res.status(404).json({ error: 'Staff member not found' });
    if (protectedAccount(req, res, staff)) return;
    const code = req.body?.code ? String(req.body.code) : null;
    if (code && !isCode(code)) return res.status(400).json({ error: 'A staff code is 4 to 6 digits' });
    if (code && codeTaken(code, staff.id)) return res.status(400).json({ error: 'Someone already has that code. Choose another.' });
    setCode(staff.id, code);
    logActivity(req, 'staff.code', `${code ? 'Set' : 'Cleared'} ${staff.name}'s staff code`);
    res.json({ ok: true, has_code: !!code });
  });

  // Owner: look up a person's code. A code signs someone's work, so only the main owner and Owner accounts may (an
  // admin account's own code: the main owner only), and the activity history says who looked.
  const maySeeCode = (req, staff) => !req.staff || req.staff.admin_role === 'owner' && !staff.admin_role;
  app.post('/api/admin/staff/:id/staff-code/show', requireRole('admin'), (req, res) => {
    const staff = db.prepare('SELECT * FROM staff WHERE id = ? AND active = 1').get(Number(req.params.id));
    if (!staff) return res.status(404).json({ error: 'Staff member not found' });
    if (!maySeeCode(req, staff)) return res.status(403).json({ error: staff.admin_role ? `Only the main owner can see ${staff.name}’s code` : 'Only an owner can see staff codes' });
    if (!staff.code_hash) return res.status(404).json({ error: `${staff.name} has no staff code` });
    const code = openCode(staff.code_sealed, staff.id, secret);
    if (code) logActivity(req, 'staff.code', `Looked up ${staff.name}'s staff code`);
    res.set('Cache-Control', 'no-store').json({ code });
  });

  // Owner: every staff code use (and wrong code) on one day, newest first, with a summary per person.
  app.get('/api/admin/pin-log', requireRole('admin'), (req, res) => {
    const date = /^\d{4}-\d{2}-\d{2}$/.test(String(req.query.date ?? '')) ? String(req.query.date) : localDate();
    const entries = db.prepare('SELECT l.*, o.id AS found_order, o.station, o.receipt_no FROM pin_log l LEFT JOIN orders o ON o.id = l.order_id WHERE l.business_date = ? ORDER BY l.id DESC').all(date)
      .map(({ found_order, station, receipt_no, ...l }) => ({ ...l, receipt_label: found_order ? receiptLabel({ id: found_order, station, receipt_no }) : null }));
    const people = db.prepare(
      `SELECT staff_id, MAX(staff_name) AS name, MAX(staff_role) AS role,
              SUM(result = 'ok' AND action = 'sign-in') AS sign_ins,
              SUM(result = 'ok' AND action IN ('ring up an order', 'bill out', 'take payment')) AS sales,
              SUM(result = 'ok' AND action IN ('send an order', 'ask for the bill')) AS orders_sent,
              SUM(result = 'ok' AND action IN ('change stock', 'add an inventory item', 'remove an inventory item', 'change what a dish uses')) AS stock,
              SUM(result = 'denied') AS denied, MIN(at) AS first_at, MAX(at) AS last_at
         FROM pin_log WHERE business_date = ? AND staff_id IS NOT NULL GROUP BY staff_id ORDER BY name`).all(date);
    const wrong = db.prepare("SELECT COUNT(*) AS n FROM pin_log WHERE business_date = ? AND result = 'wrong'").get(date).n;
    res.json({ date, today: localDate(), entries, people, wrong });
  });

  return { gate, isCode, codeTaken, codeRequired, setCode, lastUsers, whose, warm, logPin, protectedAccount, maySeeCode };
}

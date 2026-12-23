import { STAFF_ROLES, hashSecret, matchesHash, rolesOf } from './staff-access.js';

// ---------- Admin accounts ----------
// The main owner login (the store's admin password) manages everything, including who else gets into the admin panel.
// Each admin account is a staff record with its own password and a role:
//   owner     – every page and setting, except the main login and the admin accounts. Their staff code also opens
//               every screen (cashier, waiter, kitchen, inventory).
//   manager   – only the pages the main owner ticked.
//   viewer    – every page, read only.
//   inventory – the inventory office: the detailed inventory view, read only.
// What each role may reach is checked on the server for every request (requireRole calls accountAllows).
export const ACCOUNT_LABEL = { owner: 'Owner', manager: 'Manager', viewer: 'Viewer', inventory: 'Inventory office' };
const ACCOUNT_ROLES = Object.keys(ACCOUNT_LABEL);
// The admin panel's pages a manager can be given, and the parts of the server each one uses.
export const PAGES = {
  overview: { label: 'Overview & live panel', paths: ['/api/admin/insights', '/api/admin/day', '/api/admin/history', '/api/admin/period', '/api/admin/kpi', '/api/admin/table-metrics', '/api/admin/screens', '/api/admin/tables', '/api/tables', '/api/kitchen/tickets'] },
  sales: { label: 'Sales & orders', paths: ['/api/admin/day', '/api/admin/sales-report', '/api/admin/shift-reports', '/api/orders', '/api/pos', '/api/menu', '/api/tables'] },
  activity: { label: 'Activity history', paths: ['/api/admin/activity', '/api/admin/day'] },
  performance: { label: 'Performance & events', paths: ['/api/admin/period', '/api/admin/events', '/api/admin/table-heat', '/api/admin/table-metrics', '/api/admin/kpi', '/api/admin/history'] },
  service: { label: 'Tables & menu', paths: ['/api/admin/tables', '/api/admin/menu', '/api/admin/menu-requests', '/api/menu', '/api/tables'] },
  inventory: { label: 'Inventory', paths: ['/api/admin/inventory', '/api/admin/recipes', '/api/inventory', '/api/menu'] },
  staff: { label: 'Staff & access', paths: ['/api/admin/staff', '/api/admin/security', '/api/admin/pin-log', '/api/admin/pins', '/api/admin/sign-in-settings', '/api/admin/passkeys'] },
  messages: { label: 'Messages', paths: ['/api/admin/messages'] },
};
// Extra rights the main owner ticks for one account, whatever its role (except the inventory office).
export const POWERS = { house: 'Approves “On the house” orders', admins: 'Sees the admins and can add new ones' };
const readList = (text, allowed) => { try { const l = JSON.parse(text ?? '[]'); return Array.isArray(l) ? l.filter((p) => Object.hasOwn(allowed, p)) : []; } catch { return []; } };
export const pagesOf = (s) => readList(s?.admin_pages, PAGES);
export const powersOf = (s) => (!s?.admin_role || s.admin_role === 'inventory' ? [] : readList(s.admin_powers, POWERS));
const INVENTORY_OFFICE = ['/api/inventory', '/api/admin/inventory', '/api/admin/recipes', '/api/menu'];
// Alerts and chat reach everyone with an admin account; price-rise.js limits undoing one to owners.
const ALWAYS = ['/api/admin/menu-changes', '/api/admin/price-rise', '/api/admin/chat'];
const MAIN_ONLY = ['/api/admin/accounts', '/api/admin/password', '/api/admin/house', '/api/admin/reset-statistics'];
const under = (path, prefixes) => prefixes.some((p) => path === p || path.startsWith(`${p}/`));

// May this admin account make this request? `mainKey` marks a change to the main owner's own Face ID / fingerprint.
export function accountAllows(account, method, fullPath, mainKey = false) {
  const path = fullPath.toLowerCase(); // routes ignore capitals
  if (under(path, ALWAYS)) return true;
  const read = method === 'GET' || method === 'HEAD', powers = powersOf(account);
  // See the accounts and add one; changing or removing an account stays with the main owner.
  if (powers.includes('admins') && path.replace(/\/+$/, '') === '/api/admin/accounts' && (read || method === 'POST')) return true;
  if (powers.includes('house') && under(path, ['/api/admin/house'])) return true;
  if (under(path, MAIN_ONLY) || mainKey) return false;
  switch (account.admin_role) {
    case 'owner': return true;
    case 'viewer': return read;
    case 'inventory': return read && under(path, INVENTORY_OFFICE);
    case 'manager': return pagesOf(account).some((p) => under(path, PAGES[p].paths));
    default: return false;
  }
}

// The admin account whose password this is, or null.
export function accountByPassword(db, password) {
  if (typeof password !== 'string' || password.length < 10 || password.length > 200) return null;
  return db.prepare('SELECT id, name, owner_password FROM staff WHERE active = 1 AND admin_role IS NOT NULL AND owner_password IS NOT NULL').all()
    .find((s) => matchesHash(password, s.owner_password)) ?? null;
}

export function registerAdminAccounts({ app, db, logActivity, matchesSecret, staffCodes, endAdminSessions }) {
  const list = () => db.prepare(`SELECT id, name, role, roles, admin_role, admin_pages, admin_powers, created_at, code_hash IS NOT NULL AS has_code
    FROM staff WHERE active = 1 AND admin_role IS NOT NULL ORDER BY name`).all()
    .map((s) => ({ id: s.id, name: s.name, role: s.admin_role, pages: pagesOf(s), powers: powersOf(s), has_code: !!s.has_code, screens: s.admin_role === 'owner' ? STAFF_ROLES : rolesOf(s), created_at: s.created_at }));
  const readAccess = (body) => {
    const role = body?.role;
    if (!ACCOUNT_ROLES.includes(role)) return { error: 'Choose a role: Owner, Manager, Viewer or Inventory office' };
    const pages = role === 'manager' ? Object.keys(PAGES).filter((p) => Array.isArray(body.pages) && body.pages.includes(p)) : [];
    if (role === 'manager' && !pages.length) return { error: 'Tick at least one page this manager can open' };
    return { role, pages };
  };
  // Long enough, and not anyone else's: the password alone says who is signing in.
  const passwordProblem = (password, exceptId = 0) => {
    if (typeof password !== 'string' || password.length < 10 || password.length > 200) return 'The password must be at least 10 characters';
    if (matchesSecret('admin', password)) return 'That is the main owner password. Choose a different one.';
    const other = accountByPassword(db, password);
    return other && other.id !== exceptId ? 'Another account already uses that password. Choose a different one.' : null;
  };
  const save = (id, { role, pages }) => db.prepare('UPDATE staff SET admin_role = ?, admin_pages = ? WHERE id = ?').run(role, JSON.stringify(pages), id);
  const savePowers = (id, value) => { if (Array.isArray(value)) db.prepare('UPDATE staff SET admin_powers = ? WHERE id = ?').run(JSON.stringify(Object.keys(POWERS).filter((p) => value.includes(p))), id); };
  const savePassword = (id, password) => db.prepare('UPDATE staff SET owner_password = ? WHERE id = ?').run(hashSecret(password), id);
  const describe = ({ role, pages }) => `${ACCOUNT_LABEL[role]}${pages.length ? ` (${pages.map((p) => PAGES[p].label).join(', ')})` : ''}`;
  const find = (req, res) => {
    const s = db.prepare('SELECT * FROM staff WHERE id = ? AND active = 1 AND admin_role IS NOT NULL').get(Number(req.params.id));
    if (!s) res.status(404).json({ error: 'Account not found' });
    return s;
  };

  app.get('/api/admin/accounts', (req, res) => res.json({
    accounts: list(), developer: !req.staff, powers: POWERS, roles: ACCOUNT_LABEL,
    pages: Object.fromEntries(Object.entries(PAGES).map(([id, p]) => [id, p.label])),
    candidates: db.prepare('SELECT id, name FROM staff WHERE active = 1 AND admin_role IS NULL ORDER BY name').all(),
  }));
  app.post('/api/admin/accounts', (req, res) => {
    const access = readAccess(req.body), bad = (error, status = 400) => res.status(status).json({ error });
    if (access.error) return bad(access.error);
    // An account can't hand out more than it has: only the main login and owners make another owner.
    if (req.staff && access.role === 'owner' && req.staff.admin_role !== 'owner') return bad('Only an owner can add an owner', 403);
    const problem = passwordProblem(req.body?.password);
    if (problem) return bad(problem);
    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '', code = req.body?.code ? String(req.body.code) : '';
    if (code && !staffCodes.isCode(code)) return bad('A staff code is 4 to 6 digits');
    let id = null;
    if (req.body?.staffId) {
      const s = db.prepare('SELECT * FROM staff WHERE id = ? AND active = 1').get(Number(req.body.staffId));
      if (!s) return bad('Staff member not found', 404);
      if (s.admin_role) return bad(`${s.name} already has an admin account`, 409);
      id = s.id;
    } else {
      if (!name || name.length > 40) return bad('Enter their name');
      if (db.prepare('SELECT 1 FROM staff WHERE lower(name) = lower(?) AND active = 1').get(name)) return bad(`${name} is already on the staff list. Choose them from the list instead.`);
    }
    if (code && staffCodes.codeTaken(code, id ?? 0)) return bad('Someone already has that code. Choose another.');
    id ??= Number(db.prepare("INSERT INTO staff (name, role, roles, created_at) VALUES (?, 'account', 'account', ?)").run(name, new Date().toISOString()).lastInsertRowid);
    save(id, access);
    savePowers(id, req.staff ? [] : req.body.powers ?? []); // extra rights come from the main owner only
    savePassword(id, req.body.password);
    if (code) staffCodes.setCode(id, code);
    const who = db.prepare('SELECT name FROM staff WHERE id = ?').get(id).name;
    logActivity(req, 'account.added', `Gave ${who} an admin account: ${describe(access)}`);
    res.status(201).json({ id, name: who });
  });
  app.put('/api/admin/accounts/:id', (req, res) => {
    const s = find(req, res); if (!s) return;
    const access = readAccess(req.body);
    if (access.error) return res.status(400).json({ error: access.error });
    save(s.id, access); savePowers(s.id, req.body.powers);
    logActivity(req, 'account.changed', `${s.name}’s admin account is now ${describe(access)}`);
    endAdminSessions(s.id);
    res.json({ ok: true });
  });
  app.put('/api/admin/accounts/:id/password', (req, res) => {
    const s = find(req, res); if (!s) return;
    const problem = passwordProblem(req.body?.password, s.id);
    if (problem) return res.status(400).json({ error: problem });
    savePassword(s.id, req.body.password);
    logActivity(req, 'account.password', `Changed ${s.name}’s admin password`);
    res.json({ ok: true });
  });
  // Someone who was only an account (no screens of their own) leaves the staff list with it.
  app.delete('/api/admin/accounts/:id', (req, res) => {
    const s = find(req, res); if (!s) return;
    const accountOnly = !rolesOf(s).length;
    db.prepare("UPDATE staff SET admin_role = NULL, admin_pages = '[]', admin_powers = '[]', owner_password = NULL, active = ? WHERE id = ?").run(accountOnly ? 0 : 1, s.id);
    if (accountOnly) db.prepare('DELETE FROM passkeys WHERE staff_id = ?').run(s.id);
    logActivity(req, 'account.removed', `Removed ${s.name}’s admin account`);
    endAdminSessions(s.id);
    res.json({ ok: true });
  });
}

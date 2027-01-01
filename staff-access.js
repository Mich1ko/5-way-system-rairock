import crypto from 'node:crypto';

// ---------- Which screens a person may use, and what they may do there ----------
// Each person can have several screens: a cashier who also waits tables has POS and Waiter, and their one code
// works on both. staff.roles lists them ("pos,waiter"); staff.role keeps the first, for anything that needs one.
// staff.limits lists what they may NOT do (["pay","stock"]); everyone may do everything until the owner unticks it.
export const STAFF_ROLES = ['pos', 'waiter', 'kitchen', 'inventory'];
export const ROLE_NAME = { admin: 'Owner', pos: 'Cashier', waiter: 'Waiter', kitchen: 'Kitchen', inventory: 'Inventory' };
export const screenName = (role) => (role === 'admin' ? 'admin panel' : `${(ROLE_NAME[role] ?? role).toLowerCase()} screen`);
export const roleNames = (roles) => roles.map((r) => ROLE_NAME[r]).join(' & ');

export const rolesOf = (s) => {
  const list = String(s?.roles ?? '').split(',').map((r) => r.trim()).filter((r) => STAFF_ROLES.includes(r));
  return list.length ? list : STAFF_ROLES.includes(s?.role) ? [s.role] : [];
};
// SQL: this staff row may use the screen given as the parameter.
export const HAS_ROLE = "instr(',' || COALESCE(roles, role) || ',', ',' || ? || ',') > 0";

// The screens the owner ticked: a list of known roles, at least one, no repeats. Returns { roles } or { error }.
export function readRoles(value) {
  const list = Array.isArray(value) ? value : typeof value === 'string' ? [value] : [];
  const roles = STAFF_ROLES.filter((r) => list.includes(r));
  if (!roles.length || roles.length !== list.length) return { error: 'Tick at least one screen: cashier, waiter, kitchen or inventory' };
  return { roles };
}

export const CAPS = {
  order: 'Take, change and send orders',
  pay: 'Bill out, take payment, and change or void paid receipts',
  bill: 'Ask for the bill',
  stock: 'Change stock',
  move: 'Move a party to another table, and join tables for one bill',
  approve: 'Approve or reject waiter requests',
  menu: 'Add menu items and change prices (cashier)',
};
export const limitsOf = (s) => { try { const l = JSON.parse(s?.limits ?? '[]'); return Array.isArray(l) ? l.filter((c) => Object.hasOwn(CAPS, c)) : []; } catch { return []; } };
export function readLimits(value) {
  if (value == null) return { limits: [] };
  if (!Array.isArray(value) || value.some((c) => typeof c !== 'string' || !Object.hasOwn(CAPS, c))) return { error: 'Unknown permission' };
  return { limits: [...new Set(value)] };
}

export const hashSecret = (value) => { const salt = crypto.randomBytes(16).toString('hex'); return `scrypt:${salt}:${crypto.scryptSync(value, salt, 64).toString('hex')}`; };
// A staff code the owner can look up again (see staff-codes.js). It's locked with the server's SESSION_SECRET and tied to
// its person, so a copy of the database alone doesn't give the codes away.
const sealKey = (secret) => crypto.createHash('sha256').update(`staff-codes|${secret}`).digest();
export function sealCode(code, staffId, secret) {
  const iv = crypto.randomBytes(12), cipher = crypto.createCipheriv('aes-256-gcm', sealKey(secret), iv);
  cipher.setAAD(Buffer.from(String(staffId)));
  const text = Buffer.concat([cipher.update(code, 'utf8'), cipher.final()]);
  return [iv, cipher.getAuthTag(), text].map((b) => b.toString('base64url')).join('.');
}
// The code, or null when it isn't known (set before codes could be looked up) or SESSION_SECRET has changed since.
export function openCode(sealed, staffId, secret) {
  try {
    const [iv, tag, text] = String(sealed).split('.').map((part) => Buffer.from(part, 'base64url'));
    const decipher = crypto.createDecipheriv('aes-256-gcm', sealKey(secret), iv, { authTagLength: 16 });
    decipher.setAAD(Buffer.from(String(staffId))); decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(text), decipher.final()]).toString('utf8');
  } catch { return null; }
}
export function matchesHash(value, stored) {
  const [scheme, salt, expected] = String(stored ?? '').split(':');
  if (scheme !== 'scrypt' || !salt || !expected) return false;
  const actual = crypto.scryptSync(value, salt, 64), wanted = Buffer.from(expected, 'hex');
  return actual.length === wanted.length && crypto.timingSafeEqual(actual, wanted);
}

// Runs at startup, after Barista staff became Waiters: people from before keep the one screen they had.
export function initStaffAccess(db) {
  const columns = new Set(db.prepare('PRAGMA table_info(staff)').all().map((c) => c.name));
  for (const [name, type] of Object.entries({ code_hash: 'TEXT', code_sealed: 'TEXT', roles: 'TEXT', limits: "TEXT NOT NULL DEFAULT '[]'",
    owner_password: 'TEXT', admin_role: 'TEXT', admin_pages: "TEXT NOT NULL DEFAULT '[]'", admin_powers: "TEXT NOT NULL DEFAULT '[]'" })) {
    if (!columns.has(name)) db.exec(`ALTER TABLE staff ADD COLUMN ${name} ${type}`);
  }
  db.exec("UPDATE staff SET roles = role WHERE roles IS NULL OR roles = ''");
  // Every use of a staff code, and every wrong one. A code only works on its owner's screens; a real code typed
  // on another screen (or for something they may not do) is "denied".
  db.exec(`
    CREATE TABLE IF NOT EXISTS pin_log (
      id            INTEGER PRIMARY KEY,
      at            TEXT    NOT NULL,
      business_date TEXT    NOT NULL,
      staff_id      INTEGER,                   -- NULL when the code matched nobody
      staff_name    TEXT,
      staff_role    TEXT,
      screen        TEXT    NOT NULL,          -- where it was typed
      action        TEXT    NOT NULL,          -- sign-in | ring up an order | bill out | …
      result        TEXT    NOT NULL,          -- ok | wrong | denied
      order_id      INTEGER,
      detail        TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_pin_log_date ON pin_log(business_date);
  `);
}

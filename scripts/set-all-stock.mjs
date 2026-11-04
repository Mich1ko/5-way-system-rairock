// Set every active inventory item on a running server to one quantity,
// recorded as a normal stock count (RS) so history and reconciliation stay valid.
// Usage: STOCK_PIN=... node scripts/set-all-stock.mjs [baseUrl] [quantity]
// Optional: STOCK_ROLE=admin (default inventory) to sign in with the owner password.
import { randomUUID } from 'node:crypto';

const base = (process.argv[2] || 'https://rairock-pos-production.up.railway.app').replace(/\/$/, '') + '/rairock';
const target = Number(process.argv[3] ?? 100);
const role = process.env.STOCK_ROLE || 'inventory';
const secret = process.env.STOCK_PIN;
if (!secret) { console.error('Set STOCK_PIN (inventory PIN, or owner password with STOCK_ROLE=admin).'); process.exit(1); }

const login = await fetch(`${base}/api/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ role, secret }) });
if (!login.ok) { console.error('Login failed:', (await login.json().catch(() => ({}))).error ?? login.status); process.exit(1); }
const cookie = login.headers.getSetCookie().map(c => c.split(';')[0]).join('; ');
const headers = { 'Content-Type': 'application/json', Cookie: cookie, 'X-Rairock-Screen': role };

const items = await (await fetch(`${base}/api/inventory`, { headers })).json();
if (!Array.isArray(items)) { console.error('Could not load inventory:', items); process.exit(1); }
for (const it of items) {
  if (it.quantity === target) { console.log(`= ${it.name}: already ${target}`); continue; }
  const res = await fetch(`${base}/api/inventory/${it.id}/stock`, { method: 'POST', headers, body: JSON.stringify({
    operationId: randomUUID(), expectedVersion: it.version, kind: 'count', amount: target, unit: it.unit, note: `Stock set to ${target}`,
  }) });
  const body = await res.json().catch(() => ({}));
  console.log(res.ok ? `✓ ${it.name}: ${it.quantity} → ${body.quantity} ${it.unit}` : `✗ ${it.name}: ${body.error ?? res.status}`);
}

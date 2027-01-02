import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

// `typedPrices`: by-weight dishes with no rate per 100 g, so the price of each portion is typed in.
export async function launch({ taxRate = 0, paperStock = false, typedPrices = false, askRates = false } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rairock-standalone-'));
  const probe = net.createServer();
  await new Promise(resolve => probe.listen(0, '127.0.0.1', resolve));
  const port = probe.address().port;
  await new Promise(resolve => probe.close(resolve));
  const child = spawn(process.execPath, ['server.js'], {
    cwd: path.resolve(import.meta.dirname, '../..'),
    env: { ...process.env, DATA_DIR: dir, PORT: String(port), POS_PIN: '1234',
      WAITER_PIN: '1234', INVENTORY_PIN: '1234', KITCHEN_PIN: '4321',
      ADMIN_PASSWORD: 'test-password', SESSION_SECRET: 'rairock-tests',
      RAIROCK_POS_PIN: '5678', RAIROCK_WAITER_PIN: '5678',
      RAIROCK_INVENTORY_PIN: '5678', RAIROCK_KITCHEN_PIN: '8765',
      RAIROCK_ADMIN_PASSWORD: 'test-password', TAX_RATE: String(taxRate), PAPER_STOCK: paperStock ? 'on' : 'off', TZ: 'Asia/Manila' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => { child.kill(); reject(new Error(output)); }, 15000);
    child.stdout.on('data', chunk => {
      output += chunk;
      if (output.includes('RaiRock POS running')) { clearTimeout(timer); resolve(); }
    });
    child.stderr.on('data', chunk => { output += chunk; });
    child.on('exit', code => { clearTimeout(timer); reject(new Error(`Server exit ${code}: ${output}`)); });
  });
  const db = new DatabaseSync(path.join(dir, fs.readdirSync(dir).find(name => name.endsWith('.db'))));
  db.exec('PRAGMA busy_timeout = 5000');
  if (typedPrices) db.exec("UPDATE menu_items SET price_cents = 0 WHERE pricing_mode = 'weight'");
  // The cashier's question about today's prices is answered already, except in the tests about it.
  if (!askRates) db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('day_rates_day', ?)").run(new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Manila' }).format(new Date()));
  db.close();
  const base = `http://127.0.0.1:${port}`;
  const request = async (url, cookie = '', body, method) => {
    // Exercise the current client write contract. Explicit values are retained
    // so stale-version and duplicate-operation tests can still send conflicts.
    const verb = method ?? (body ? 'POST' : 'GET');
    if (body && (/^\/api\/inventory\/items$/.test(url) || /^\/api\/inventory\/\d+\/stock$/.test(url) || /^\/api\/admin\/(recipes|inventory)\/\d+$/.test(url) || /^\/api\/orders\/\d+(\/void)?$/.test(url) && ['PATCH','POST'].includes(verb))) {
      body = { operationId: crypto.randomUUID(), ...body };
      const recipe = /^\/api\/admin\/recipes\/(\d+)$/.exec(url);
      const stock = /^\/api\/(?:admin\/)?inventory\/(\d+)/.exec(url);
      const order = /^\/api\/orders\/(\d+)/.exec(url);
      if (recipe) {
        const setup = await request('/api/admin/inventory/setup',cookie);
        body = { mode: body.ingredients?.length ? 'recipe' : 'untracked', expectedVersion: setup.data.find?.(m=>m.id===Number(recipe[1]))?.recipe_version, ...body };
      }
      if (stock) {
        const stocks = await request('/api/inventory',cookie);
        body = { expectedVersion: stocks.data.find?.(i=>i.id===Number(stock[1]))?.version, note:'Test stock entry', ...body };
      }
      if (order && body.expectedVersion === undefined) {
        const current = await request(`/api/orders/${order[1]}`,cookie);
        body = { expectedVersion:current.data.version,...body };
      }
    }
    const response = await fetch(`${base}/rairock${url}`, {
      method: method ?? (body ? 'POST' : 'GET'),
      headers: { cookie, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: response.status, data: await response.json(),
      cookie: response.headers.get('set-cookie')?.split(';')[0] };
  };
  const login = async role => {
    const result = await request('/api/login', '', { role,
      secret: role === 'admin' ? 'test-password' : role === 'kitchen' ? '8765' : '5678' });
    if (result.status !== 200) throw new Error(`Login failed: ${JSON.stringify(result.data)}`);
    return result.cookie;
  };
  return { dir, child, base, request, login, async close() {
    if (child.exitCode === null && child.signalCode === null) {
      child.kill('SIGTERM'); await new Promise(resolve => child.once('exit', resolve));
    }
    fs.rmSync(dir, { recursive: true, force: true });
  } };
}

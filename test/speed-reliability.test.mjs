import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { gunzipSync } from 'node:zlib';
import express from 'express';
import { backupDue, dailyBackup } from '../db-care.js';
import { compressJson, serveAssets } from '../http-speed.js';
import { launch } from './support/server.mjs';

const folder = () => fs.mkdtempSync(path.join(os.tmpdir(), 'rairock-care-'));
// The answer exactly as sent, without unpacking it.
const get = (base, url, encoding) => new Promise((resolve, reject) => {
  http.get(base + url, { headers: encoding ? { 'Accept-Encoding': encoding } : {} }, (res) => {
    const parts = []; res.on('data', (d) => parts.push(d)); res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(parts) }));
  }).on('error', reject);
});

test('built files are compressed and kept; lists are compressed; small answers and other browsers are left alone', async () => {
  const dir = folder(), app = express();
  fs.writeFileSync(path.join(dir, 'app-abc.js'), 'let a=1;'.repeat(500));
  compressJson(app); serveAssets(app, dir);
  app.get('/list', (_, res) => res.json(Array.from({ length: 200 }, (_, id) => ({ id, name: 'Sinigang na hipon ñ ₱' }))));
  app.get('/small', (_, res) => res.json({ ok: true }));
  const server = app.listen(0, '127.0.0.1'); await new Promise((r) => server.once('listening', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const js = await get(base, '/assets/app-abc.js', 'gzip');
    assert.equal(js.headers['content-encoding'], 'gzip'); assert.match(js.headers['cache-control'], /immutable/);
    assert.equal(gunzipSync(js.body).toString(), 'let a=1;'.repeat(500));
    assert.equal((await get(base, '/assets/app-abc.js', 'br, gzip')).headers['content-encoding'], 'br');
    assert.equal((await get(base, '/assets/app-abc.js')).headers['content-encoding'], undefined);
    assert.equal((await get(base, '/assets/missing.js', 'gzip')).status, 404);
    assert.equal((await get(base, '/assets/..%2f..%2fserver.js', 'gzip')).status, 404);
    const list = await get(base, '/list', 'gzip');
    assert.equal(list.headers['content-encoding'], 'gzip');
    assert.equal(JSON.parse(gunzipSync(list.body))[199].name, 'Sinigang na hipon ñ ₱');
    assert.equal(JSON.parse((await get(base, '/list')).body).length, 200);
    assert.equal((await get(base, '/small', 'gzip')).headers['content-encoding'], undefined);
  } finally { server.close(); }
});

test('daily copy: one whole copy a day, the newest three kept, skipped when the disk is short', () => {
  const dir = folder(), db = new DatabaseSync(path.join(dir, 'rairock.db'));
  db.exec("CREATE TABLE sales(total INTEGER); INSERT INTO sales VALUES (39800),(25800)");
  assert.equal(dailyBackup(db, dir, '2026-12-20', { freeBytes: () => 1024 }), null);
  const file = dailyBackup(db, dir, '2026-12-20');
  const copy = new DatabaseSync(file, { readOnly: true });
  assert.equal(copy.prepare('SELECT SUM(total) n FROM sales').get().n, 65600); copy.close();
  assert.equal(dailyBackup(db, dir, '2026-12-20'), null, 'not twice in a day');
  fs.writeFileSync(path.join(dir, 'rairock-backups', 'before-reset.db'), 'kept');
  for (const day of ['2026-12-21', '2026-12-22', '2026-12-23']) assert(dailyBackup(db, dir, day));
  assert.deepEqual(fs.readdirSync(path.join(dir, 'rairock-backups')).sort(),
    ['before-reset.db', 'daily-2026-12-21.db', 'daily-2026-12-22.db', 'daily-2026-12-23.db']);
  db.close();
});

test('daily copy: made before service, or at any hour when two days are missing', () => {
  const dir = folder(), at = (manila) => new Date(`${manila}:00+08:00`);
  assert.equal(backupDue(dir, at('2026-12-25T13:00')), '2026-12-25', 'none yet');
  fs.mkdirSync(path.join(dir, 'rairock-backups')); fs.writeFileSync(path.join(dir, 'rairock-backups', 'daily-2026-12-24.db'), '');
  assert.equal(backupDue(dir, at('2026-12-25T01:00')), null);
  assert.equal(backupDue(dir, at('2026-12-25T04:00')), '2026-12-25');
  assert.equal(backupDue(dir, at('2026-12-25T13:00')), null);
  assert.equal(backupDue(dir, at('2026-12-26T13:00')), '2026-12-26');
  assert.equal(backupDue(dir, at('2026-12-24T05:00')), null, 'already made today');
});

test('the lists asked for after every order find their rows without reading every sale', async () => {
  const app = await launch();
  try {
    const db = new DatabaseSync(path.join(app.dir, 'rairock.db'), { readOnly: true });
    const plan = (sql, ...args) => db.prepare('EXPLAIN QUERY PLAN ' + sql).all(...args).map((r) => r.detail).join(' ');
    assert.match(plan("SELECT id FROM orders WHERE station=? AND status='open' ORDER BY created_at", 'cashier'), /idx_orders_unpaid/);
    assert.match(plan('SELECT id FROM orders WHERE table_id IS NOT NULL AND billed_out_at IS NULL'), /idx_orders_seated/);
    assert.match(plan('SELECT id FROM orders WHERE station=? AND created_at>=?', 'cashier', '2026-12-25'), /USING .*INDEX/);
    db.close();
  } finally { await app.close(); }
});

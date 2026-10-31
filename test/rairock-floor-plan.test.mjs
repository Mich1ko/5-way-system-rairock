import assert from 'node:assert/strict';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { initRairockTables } from '../rairock-tables.js';
import { RAIROCK_DIVIDER_Y, RAIROCK_FLOOR, RAIROCK_SKETCH_TABLES } from '../rairock-floor-plan.js';
import { CHAIR, chairsFor } from '../client/src/tables/tables.ts';

const database = () => {
  const db = new DatabaseSync(':memory:');
  db.exec('CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT); CREATE TABLE orders (id INTEGER PRIMARY KEY);');
  return db;
};
const active = db => db.prepare('SELECT * FROM floor_tables WHERE active=1 ORDER BY id').all();

test('matching capacities share dimensions, the single-seater matches a four-seater, and groups align evenly', () => {
  const byNumber = number => RAIROCK_SKETCH_TABLES.find(t => t.name === `Table ${number}`);
  const dimensions = t => [t.w, t.h].sort((a, b) => a - b);
  for (const t of RAIROCK_SKETCH_TABLES) {
    const peer = RAIROCK_SKETCH_TABLES.find(p => p.seats === t.seats);
    assert.deepEqual(dimensions(t), dimensions(peer));
  }
  assert.deepEqual(dimensions(byNumber(26)), dimensions(byNumber(12)));
  const cx = number => { const t = byNumber(number); return t.x + t.w / 2; };
  const cy = number => { const t = byNumber(number); return t.y + t.h / 2; };
  for (const row of [[4,5,6], [7,8,9], [10,11], [12,13,26], [14,15,16,17,18,19], [20,21,22,23,24,25]]) {
    const pitch = cx(row[1]) - cx(row[0]);
    for (const [i, number] of row.entries()) {
      assert.equal(cy(number), cy(row[0]));
      assert.equal(cx(number), cx(row[0]) + i * pitch);
    }
  }
  assert.equal(cy(10) - cy(8), cy(12) - cy(10));
  assert.ok(cy(10) - cy(8) >= 240, 'Central rows use the available room height');
  assert.ok(cx(15) - cx(14) >= 140, 'Right-hand tables have breathing room');
  assert.ok([4,5,6].every(number => byNumber(number).y + byNumber(number).h < RAIROCK_DIVIDER_Y));
  assert.ok(cy(7) - RAIROCK_DIVIDER_Y <= 140, 'Main seating starts near the tent boundary');
  for (const column of [[4,7], [5,8,10,12], [6,9,11,13], [1,2,3], ...Array.from({ length: 6 }, (_, i) => [14+i,20+i])]) {
    assert.ok(column.every(number => cx(number) === cx(column[0])));
  }
});

test('sketch retains mixed capacities and chair placement without overlapping furniture', () => {
  assert.equal(RAIROCK_SKETCH_TABLES.length, 26);
  const arrangements = [
    [2,2,1,1], [2,2,1,1], [0,0,2,2],
    [2,2,0,0], [2,2,0,0], [2,2,0,0],
    [1,1,2,2], [1,1,3,3], [1,1,3,3],
    [1,1,2,2], [1,1,4,4], [2,2,0,0], [2,2,0,0],
    ...Array.from({ length: 12 }, () => [2,2,1,1]), [0,1,0,0],
  ];
  const boxes = [];
  for (const [i, t] of RAIROCK_SKETCH_TABLES.entries()) {
    const chairs = chairsFor(t, t.x, t.y, true);
    assert.equal(chairs.length, t.seats);
    assert.deepEqual([
      chairs.filter(c => c.x < t.x).length,
      chairs.filter(c => c.x > t.x + t.w).length,
      chairs.filter(c => c.y < t.y).length,
      chairs.filter(c => c.y > t.y + t.h).length,
    ], arrangements[i], t.name);
    boxes.push({ x: t.x, y: t.y, w: t.w, h: t.h }, ...chairs.map(c => ({ ...c, w: CHAIR, h: CHAIR })));
  }
  for (const [i, a] of boxes.entries()) {
    assert.ok(a.x >= 14 && a.y >= 6 && a.x + a.w <= RAIROCK_FLOOR.width - 14 && a.y + a.h <= RAIROCK_FLOOR.height - 6);
    for (const b of boxes.slice(i + 1)) {
      assert.ok(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y, 'Furniture must not overlap');
    }
  }
});

test('fresh sketch seed is stable across restarts', () => {
  const db = database();
  try {
    initRairockTables(db);
    const before = active(db);
    assert.equal(before.length, 26);
    initRairockTables(db);
    assert.deepEqual(active(db), before);
  } finally { db.close(); }
});

test('legacy placeholders upgrade without changing table IDs, orders, or later edits', () => {
  const db = database();
  try {
    initRairockTables(db);
    db.exec("DELETE FROM floor_tables; DELETE FROM settings WHERE key='rairock_floor_sketch_v1';");
    const insert = db.prepare("INSERT INTO floor_tables(id,name,seats,x,y,w,h,created_at) VALUES (?,?,4,130,180,90,50,'2026-10-31')");
    for (let i = 0; i < 10; i++) insert.run(40 + i, `Table ${i + 1}`);
    db.exec("INSERT INTO orders(id,table_id,table_name,guests) VALUES(1,40,'Table 1',3)");
    const order = db.prepare('SELECT * FROM orders').get();
    initRairockTables(db);
    assert.equal(active(db).length, 26);
    assert.equal(active(db)[0].id, 40);
    assert.equal(active(db)[0].seats, 6);
    assert.equal(active(db)[25].name, 'Table 26');
    assert.deepEqual(db.prepare('SELECT * FROM orders').get(), order);
    db.exec('UPDATE floor_tables SET x=200 WHERE id=40');
    initRairockTables(db);
    assert.equal(active(db)[0].x, 200);
  } finally { db.close(); }
});

test('custom rooms are not overwritten by the sketch upgrade', () => {
  const db = database();
  try {
    initRairockTables(db);
    db.exec("DELETE FROM settings WHERE key='rairock_floor_sketch_v1'; UPDATE floor_tables SET name='Patio' WHERE id=1;");
    const before = active(db);
    initRairockTables(db);
    assert.deepEqual(active(db), before);
  } finally { db.close(); }
});

test('blanket six-seat version corrects capacities, adds the single-seater, and preserves IDs, moves, orders, and later edits', () => {
  const db = database();
  try {
    initRairockTables(db);
    db.exec("DELETE FROM floor_tables WHERE name='Table 26'; UPDATE floor_tables SET seats=6; DELETE FROM settings WHERE key='rairock_floor_sketch_v3'; UPDATE floor_tables SET x=200 WHERE id=3; INSERT INTO orders(id,table_id,table_name,guests) VALUES(1,3,'Table 3',2);");
    const before = active(db).map(t => ({ id: t.id, x: t.x, y: t.y }));
    const order = db.prepare('SELECT * FROM orders').get();
    initRairockTables(db);
    assert.equal(active(db).length, 26);
    assert.deepEqual(active(db).slice(0, 25).map(t => ({ id: t.id, x: t.x, y: t.y })), before);
    assert.deepEqual(active(db).map(t => t.seats), RAIROCK_SKETCH_TABLES.map(t => t.seats));
    assert.deepEqual(db.prepare('SELECT * FROM orders').get(), order);
    db.exec('UPDATE floor_tables SET seats=5 WHERE id=3');
    initRairockTables(db);
    assert.equal(active(db)[2].seats, 5);
  } finally { db.close(); }
});

test('crowded sketch upgrades once without changing IDs, seats or orders', () => {
  const db = database();
  try {
    initRairockTables(db);
    db.exec("DELETE FROM settings WHERE key='rairock_floor_sketch_v5'; UPDATE floor_tables SET x=x+7,w=48,h=72; UPDATE floor_tables SET w=32,h=32 WHERE name='Table 26'; INSERT INTO orders(id,table_id,table_name,guests) VALUES(1,26,'Table 26',1);");
    const before = active(db).map(t => ({ id: t.id, seats: t.seats }));
    const order = db.prepare('SELECT * FROM orders').get();
    initRairockTables(db);
    assert.deepEqual(active(db).map(t => ({ id: t.id, seats: t.seats })), before);
    assert.deepEqual(active(db).map(({ name, seats, x, y, w, h }) => ({ name, seats, x, y, w, h })), RAIROCK_SKETCH_TABLES);
    assert.deepEqual(db.prepare('SELECT * FROM orders').get(), order);
    db.exec('UPDATE floor_tables SET x=200 WHERE id=26');
    initRairockTables(db);
    assert.equal(active(db)[25].x, 200);
  } finally { db.close(); }
});

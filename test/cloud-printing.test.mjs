import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { DatabaseSync } from 'node:sqlite';
import { registerCloudPrinting } from '../cloud-printing.js';

test('cloud queue authenticates helper, gates offline printing, claims once and acknowledges idempotently', async () => {
  const db = new DatabaseSync(':memory:');
  const app = express(); app.use(express.json());
  const token = 'test-only-printer-secret-'.repeat(3);
  const queue = registerCloudPrinting(app, db, token);
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${server.address().port}/api/print-bridge/`;
  const post = (route, body = {}, authenticated = true) => fetch(base + route, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(authenticated ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) });
  try {
    assert.equal((await post('next', {}, false)).status, 401);
    assert.throws(() => queue.enqueue(Buffer.from('test')), /offline/);
    assert.deepEqual(await (await post('next')).json(), { job: null });
    const id = queue.enqueue(Buffer.from('TEST RECEIPT'));
    const claims = await Promise.all([post('next'), post('next')]);
    const jobs = (await Promise.all(claims.map(r => r.json()))).filter(r => r.job);
    assert.equal(jobs.length, 1);
    assert.equal(jobs[0].job.id, id);
    assert.equal(Buffer.from(jobs[0].job.payload, 'base64').toString(), 'TEST RECEIPT');
    assert.equal(queue.status(id).status, 'claimed');
    assert.equal((await post(`jobs/${id}`, { status: 'submitted' })).status, 200);
    assert.equal((await post(`jobs/${id}`, { status: 'submitted' })).status, 200);
    assert.equal(queue.status(id).status, 'submitted');
    assert.equal(db.prepare('SELECT payload FROM print_jobs WHERE id=?').get(id).payload, '');
    const stale = queue.enqueue(Buffer.from('old'));
    db.prepare('UPDATE print_jobs SET created_at=0 WHERE id=?').run(stale);
    assert.equal((await (await post('next')).json()).job, null);
    // Very old terminal jobs are removed rather than unexpectedly printing later.
    assert.equal(queue.status(stale), undefined);
    const uncertain = queue.enqueue(Buffer.from('uncertain'));
    await post('next');
    db.prepare('UPDATE print_jobs SET claimed_at=0 WHERE id=?').run(uncertain);
    assert.equal((await (await post('next')).json()).job, null);
    assert.equal(queue.status(uncertain).status, 'unknown');
  } finally { await new Promise(resolve => server.close(resolve)); db.close(); }
});

test('laptop helper receives station jobs only for the printers it reports', async () => {
  const db = new DatabaseSync(':memory:');
  const app = express(); app.use(express.json());
  const token = 'test-only-printer-secret-'.repeat(3);
  const queue = registerCloudPrinting(app, db, token);
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${server.address().port}/api/print-bridge/`;
  const next = async body => (await (await fetch(base + 'next', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify(body) })).json()).job;
  try {
    // An older helper reports no printers and only drives the receipt printer.
    assert.equal(await next({}), null);
    assert.equal(queue.online('kitchen'), false);
    assert.throws(() => queue.enqueue(Buffer.from('ticket'), 'kitchen'), /kitchen printer is offline/);
    assert.equal(await next({ targets: ['receipt', 'kitchen', 'barista'] }), null);
    const kitchen = queue.enqueue(Buffer.from('KITCHEN'), 'kitchen');
    assert.equal(await next({}), null, 'a receipt-only helper does not take kitchen tickets');
    const job = await next({ targets: ['receipt', 'kitchen', 'barista'] });
    assert.equal(job.id, kitchen); assert.equal(job.target, 'kitchen');
    assert.throws(() => queue.enqueue(Buffer.from('x'), 'printer'), /Unknown printer/);
  } finally { await new Promise(resolve => server.close(resolve)); db.close(); }
});

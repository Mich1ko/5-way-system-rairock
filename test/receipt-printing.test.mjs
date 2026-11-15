import test from 'node:test';
import assert from 'node:assert/strict';
import { receiptBytes } from '../receipt-printing.js';

test('receipt includes amounts, portions, discount and cash within 32 columns', () => {
  const bytes = receiptBytes({ receipt_no: 23, created_at: '2026-10-25T12:00:00Z', items: [{ name: 'Fish', weight_value: 500, weight_unit: 'g', qty: 2, unit_price_cents: 15000 }], subtotal_cents: 30000, discount_cents: 3000, discount_json: '{"label":"PWD","reason":"Approved"}', tax_cents: 0, total_cents: 27000, cash_tendered_cents: 30000, change_cents: 3000 });
  const text = bytes.subarray(11).toString('ascii');
  for (const part of ['Order #23', 'NOT VALID', 'INPUT TAX', '2 x Fish (500 g)', 'PHP 300.00', '-PHP 30.00', 'PHP 270.00', 'Change', 'PWD']) assert.ok(text.includes(part), part);
  assert.ok(text.split('\n').every(line => line.length <= 32));
});
test('receipt data cannot inject printer control commands', () => {
  const bytes = receiptBytes({ test: true, items: [{ name: '\x1bp\x00Bad\nname', qty: 1, unit_price_cents: 1 }], total_cents: 1 });
  assert.ok(bytes.subarray(11).every(b => b === 10 || (b >= 32 && b <= 126)));
  assert.match(bytes.toString('ascii'), /TEST ONLY - NOT A SALE/);
});
test('reject invalid or oversized receipt amounts', () => {
  assert.throws(() => receiptBytes({ items: [], total_cents: null }));
  assert.throws(() => receiptBytes({ items: Array(201).fill({}), total_cents: 0 }));
});

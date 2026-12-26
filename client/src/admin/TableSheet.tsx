import { useState } from 'react';
import { createPortal } from 'react-dom';
import { dateLabel, money, shiftDate, time, todayDate } from '../shared/format';
import { STORE_NAME } from '../shared/store';
import { downloadWorkbook, type Cell } from '../shared/xlsx';
import { paymentLabel } from '../shared/payment';
import type { CounterSale, DayReport, TableVisit, FoodTimes } from '../shared/types';

// Admin → Table sheet: the restaurant's paper table log, filled in by the system. One row per customer at a table or on a
// takeout tab: Sr No. · Table No. · No. Pax · Waiter · Time in & out · Food in & food out · Food ordered · Total.
// "Food in & out" has a line per order: an additional order later in the meal gets its own in → out.
// Counter sales (no table, no takeout tab) are on the second tab. The owner can print it like the
// paper form (Grand Total, Cashier and Supervisor/Checker signatures, Date and Day) or download it as Excel;
// managers and viewers see it on screen only.
const weekday = (date: string) => new Date(`${date}T12:00:00`).toLocaleDateString('en-PH', { weekday: 'long' });
const longDate = (date: string) => new Date(`${date}T12:00:00`).toLocaleDateString('en-PH', { month: 'long', day: 'numeric', year: 'numeric' });
const timeInOut = (v: TableVisit) => `${time(v.time_in)} → ${v.time_out ? time(v.time_out) : v.takeout ? 'not picked up' : 'still seated'}`;
const foodLine = (o: FoodTimes) => `${time(o.food_in)} → ${o.serving ? 'being made' : o.no_prep ? 'at once' : time(o.food_out)}`;
const foodLines = (orders: FoodTimes[]) => orders.map((o, i) => `${i ? 'Additional: ' : ''}${foodLine(o)}`);
const ordered = (items: { name: string; qty: number }[]) => items.map(i => `${i.qty}× ${i.name}`).join(', ');
const tableNo = (v: TableVisit) => v.table_name;
const pax = (v: TableVisit) => (v.takeout ? '—' : String(v.guests ?? '—'));
const waiters = (names: string[]) => names.join(', ') || '—';
type Totals = { paid: number; unpaid: number };
const paidBy = (c: CounterSale) => c.unpaid ? 'Not paid yet' : paymentLabel(c.payment_method);
const unpaidRow = (t: Totals) => t.unpaid > 0 && <tr><td colSpan={7} className="num">Not paid yet (not in the total)</td><td className="num">{money(t.unpaid)}</td></tr>;

export function TableSheet({ report, onDay, canExport, notify }: { report: DayReport | null; onDay: (date: string) => void; canExport: boolean; notify: (m: string) => void }) {
  const [tab, setTab] = useState<'tables' | 'counter'>('tables'), [printing, setPrinting] = useState(false);
  if (!report) return <section className="panel"><p className="empty">Loading the day…</p></section>;
  const visits = [...(report.tableVisits ?? [])].sort((a, b) => (a.time_in < b.time_in ? -1 : 1)), counter = report.counterSales ?? [];
  // The Grand Total is money received. What tables still have open is shown apart, so the sheet agrees with the sales.
  const tables: Totals = visits.reduce((t, v) => ({ paid: t.paid + v.sales_cents - v.unpaid_cents, unpaid: t.unpaid + v.unpaid_cents }), { paid: 0, unpaid: 0 });
  const counters: Totals = counter.reduce((t, c) => c.unpaid ? { ...t, unpaid: t.unpaid + c.total_cents } : { ...t, paid: t.paid + c.total_cents }, { paid: 0, unpaid: 0 });

  const excel = () => {
    const head: Cell[] = ['Sr No.', 'Table No.', 'No. Pax', 'Waiter', 'Time in & out', 'Food in & food out', 'Food ordered', 'Total'];
    const rows: Cell[][] = visits.map((v, i) => [i + 1, tableNo(v), v.takeout ? '' : v.guests ?? '', waiters(v.waiters), timeInOut(v), foodLines(v.orders).join('; '), ordered(v.items), { peso: v.sales_cents / 100 }, ...(v.unpaid_cents ? [`${money(v.unpaid_cents)} not paid yet`] : [])]);
    const counterHead: Cell[] = ['Sr No.', 'Receipt #', 'Time', 'Rung up by', 'Food in & food out', 'Items', 'Paid by', 'Total'];
    const counterRows: Cell[][] = counter.map((c, i) => [i + 1, `#${c.label}`, time(c.at), c.staff_name ?? '', foodLine(c), ordered(c.items), paidBy(c), { peso: c.total_cents / 100 }]);
    const footer = (t: Totals): Cell[][] => [[], ['', '', '', '', '', '', 'Grand Total', { peso: t.paid / 100 }], ...(t.unpaid ? [['', '', '', '', '', '', 'Not paid yet (not in the total)', { peso: t.unpaid / 100 }]] : []), ['Date', longDate(report.date)], ['Day', weekday(report.date)]];
    downloadWorkbook(`${STORE_NAME} table sheet ${report.date}`, [
      { name: 'Tables & takeout', rows: [head, ...rows, ...footer(tables)], widths: [7, 16, 8, 18, 24, 34, 60, 13, 24] },
      { name: 'Counter sales', rows: [counterHead, ...counterRows, ...footer(counters)], widths: [7, 11, 10, 18, 24, 60, 10, 13] },
    ]);
    notify(`Table sheet saved · ${visits.length} table${visits.length === 1 ? '' : 's'}, ${counter.length} counter sale${counter.length === 1 ? '' : 's'}`);
  };
  const print = () => {
    setPrinting(true); document.documentElement.classList.add('printing-report');
    const done = () => { document.documentElement.classList.remove('printing-report'); setPrinting(false); window.removeEventListener('afterprint', done); };
    window.addEventListener('afterprint', done);
    window.setTimeout(() => window.print(), 150);
  };

  return <section className="panel table-sheet">
    <div className="day-nav"><button className="btn small" aria-label="Day before" onClick={() => onDay(shiftDate(report.date, -1))}>‹</button><h2>{report.isToday ? 'Today' : dateLabel(report.date)} · {weekday(report.date)}</h2><button className="btn small" aria-label="Day after" disabled={report.isToday} onClick={() => onDay(shiftDate(report.date, 1))}>›</button><input type="date" aria-label="Choose a day" value={report.date} max={todayDate()} onChange={e => e.target.value && onDay(e.target.value)} /></div>
    <div className="ts-head">
      <div className="perf-units">{([['tables', `Tables & takeout (${visits.length})`], ['counter', `Counter sales (${counter.length})`]] as const).map(([id, label]) => <button key={id} className={`chip ${tab === id ? 'active' : ''}`} onClick={() => setTab(id)}>{label}</button>)}</div>
      {canExport ? <div className="ts-actions"><button className="btn" onClick={print}>Print sheet</button><button className="btn primary" onClick={excel}>Download Excel</button></div>
        : <p className="hint">View only. The owner can print it or download it as Excel.</p>}
    </div>
    {tab === 'tables' ? <SheetTable visits={visits} total={tables} /> : <CounterTable sales={counter} total={counters} />}
    {printing && createPortal(<PrintedSheet date={report.date} visits={visits} counter={counter} tables={tables} counters={counters} />, document.body)}
  </section>;
}

function SheetTable({ visits, total }: { visits: TableVisit[]; total: Totals }) {
  if (!visits.length) return <p className="empty">No tables or takeouts on this day.</p>;
  return <div className="table-wrap"><table className="ts-table"><thead><tr><th>Sr No.</th><th>Table No.</th><th>No. Pax</th><th>Waiter</th><th>Time in &amp; out</th><th>Food in &amp; food out</th><th>Food ordered</th><th className="num">Total</th></tr></thead>
    <tbody>{visits.map((v, i) => <tr key={v.key}>
      <td>{i + 1}</td><td><strong>{tableNo(v)}</strong></td><td>{pax(v)}</td><td>{waiters(v.waiters)}</td>
      <td className={v.time_out ? '' : 'ts-open'}>{timeInOut(v)}</td>
      <td>{foodLines(v.orders).map((line, n) => <div key={n} className={n ? 'ts-more' : ''}>{line}</div>)}</td>
      <td className="ts-food">{ordered(v.items)}</td>
      <td className="num">{money(v.sales_cents)}{v.unpaid_cents > 0 && <div className="muted">{v.unpaid_cents < v.sales_cents ? `${money(v.unpaid_cents)} ` : ''}not paid yet</div>}</td>
    </tr>)}</tbody>
    <tfoot><tr><td colSpan={7} className="num"><strong>Grand Total</strong></td><td className="num"><strong>{money(total.paid)}</strong></td></tr>{unpaidRow(total)}</tfoot></table></div>;
}

function CounterTable({ sales, total }: { sales: CounterSale[]; total: Totals }) {
  if (!sales.length) return <p className="empty">No counter sales on this day.</p>;
  return <div className="table-wrap"><table className="ts-table"><thead><tr><th>Sr No.</th><th>Receipt #</th><th>Time</th><th>Rung up by</th><th>Food in &amp; food out</th><th>Items</th><th>Paid by</th><th className="num">Total</th></tr></thead>
    <tbody>{sales.map((c, i) => <tr key={c.label + c.at}><td>{i + 1}</td><td>#{c.label}</td><td>{time(c.at)}</td><td>{c.staff_name ?? '—'}</td><td>{foodLine(c)}</td><td className="ts-food">{ordered(c.items)}</td><td>{paidBy(c)}</td><td className="num">{money(c.total_cents)}</td></tr>)}</tbody>
    <tfoot><tr><td colSpan={7} className="num"><strong>Grand Total</strong></td><td className="num"><strong>{money(total.paid)}</strong></td></tr>{unpaidRow(total)}</tfoot></table></div>;
}

// On paper: the same columns as the restaurant's form, then the Grand Total, the two signature lines and the Date and Day.
function PrintedSheet({ date, visits, counter, tables, counters }: { date: string; visits: TableVisit[]; counter: CounterSale[]; tables: Totals; counters: Totals }) {
  const signatures = <div className="ts-sign"><div><span />Print Name &amp; Signature:<br />Cashier</div><div><span />Print Name &amp; Signature:<br />Supervisor/Checker</div><div className="ts-date">Date: {longDate(date)}<br />Day: {weekday(date)}</div></div>;
  return <div className="report-print ts-print">
    <h1>{STORE_NAME} · Table sheet</h1>
    <table><thead><tr><th>Sr No.</th><th>Table No.</th><th>No. Pax</th><th>Waiter</th><th>Time in &amp; out</th><th>Food in &amp; food out</th><th>Food ordered</th><th>Total</th></tr></thead>
      <tbody>{visits.map((v, i) => <tr key={v.key}><td>{i + 1}</td><td>{tableNo(v)}</td><td>{pax(v)}</td><td>{waiters(v.waiters)}</td><td>{timeInOut(v)}</td><td>{foodLines(v.orders).map((l, n) => <div key={n}>{l}</div>)}</td><td>{ordered(v.items)}</td><td>{money(v.sales_cents)}{v.unpaid_cents > 0 && <div>not paid yet</div>}</td></tr>)}
        {!visits.length && <tr><td colSpan={8}>No tables or takeouts on this day.</td></tr>}</tbody>
      <tfoot><tr><td colSpan={7} className="ts-grand">Grand Total:</td><td><strong>{money(tables.paid)}</strong></td></tr>{unpaidRow(tables)}</tfoot></table>
    {signatures}
    {counter.length > 0 && <div className="ts-page">
      <h1>{STORE_NAME} · Counter sales</h1>
      <table><thead><tr><th>Sr No.</th><th>Receipt #</th><th>Time</th><th>Rung up by</th><th>Food in &amp; food out</th><th>Items</th><th>Paid by</th><th>Total</th></tr></thead>
        <tbody>{counter.map((c, i) => <tr key={c.label + c.at}><td>{i + 1}</td><td>#{c.label}</td><td>{time(c.at)}</td><td>{c.staff_name ?? '—'}</td><td>{foodLine(c)}</td><td>{ordered(c.items)}</td><td>{paidBy(c)}</td><td>{money(c.total_cents)}</td></tr>)}</tbody>
        <tfoot><tr><td colSpan={7} className="ts-grand">Grand Total:</td><td><strong>{money(counters.paid)}</strong></td></tr>{unpaidRow(counters)}</tfoot></table>
      {signatures}
    </div>}
  </div>;
}

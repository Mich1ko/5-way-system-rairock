import { useState, type CSSProperties } from 'react';
import { RankingControl, rankItems, type BestItem, type Ranking } from './best-sellers';

type Summary = { receipts: number; gross_cents: number; net_sales_cents: number; discount_cents: number; tax_cents: number; average_receipt_cents: number | null; discounted_receipts: number; void_count: number; void_cents: number; table_receipts: number; counter_receipts: number; barista_receipts: number; payments?: Record<'cash' | 'card' | 'qr', { receipts: number; gross_cents: number }> };
type Share = { name: string; qty: number; revenue_cents: number };
export type BusinessReport = Summary & { from: string; to: string; previousFrom: string; previousTo: string; previous: Summary; daily: (Summary & { date: string })[];
  heatmap: { receipts: number; net_sales_cents: number }[][]; discounts: { label: string; receipts: number; discount_cents: number }[]; topItems: BestItem[]; stations: Share[]; categories: Share[] };

export const money = (cents: number) => new Intl.NumberFormat('en-PH', { style: 'currency', currency: 'PHP' }).format(cents / 100);
export function change(now: number | null, before: number | null, lowerIsBetter = false) {
  if (now == null || before == null || before === 0) return { text: 'No prior baseline', tone: '' };
  const pct = (now - before) / before * 100;
  return { text: `${pct > 0 ? '+' : ''}${pct.toFixed(1)}% vs prior period`, tone: pct === 0 ? '' : (pct > 0) !== lowerIsBetter ? 'up' : 'down' };
}
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const hourLabel = (h: number) => `${h % 12 || 12}${h < 12 ? 'am' : 'pm'}`;

export function SalesPerformance({ report }: { report: BusinessReport }) {
  const p = report.previous;
  const cards: [string, string, string, number | null, number | null, boolean?][] = [
    ['Net sales', money(report.net_sales_cents), 'After discounts · excludes tax', report.net_sales_cents, p.net_sales_cents],
    ['Paid receipts', String(report.receipts), `${report.table_receipts} table · ${report.counter_receipts} takeout${report.barista_receipts ? ` · ${report.barista_receipts} old barista till` : ''}`, report.receipts, p.receipts],
    ['Average receipt', report.average_receipt_cents == null ? '—' : money(report.average_receipt_cents), 'Customer bill · includes tax', report.average_receipt_cents, p.average_receipt_cents],
    ['Discounts given', money(report.discount_cents), `${report.discounted_receipts} discounted receipts`, report.discount_cents, p.discount_cents, true],
    ['Voided', money(report.void_cents), `${report.void_count} receipts · excluded from sales`, report.void_cents, p.void_cents, true],
  ];
  return <>
    <div className="kpi-sales-cards">{cards.map(([label, value, note, now, before, lowerIsBetter]) => { const delta = change(now, before, lowerIsBetter); return <article className="kpi-card" key={label}><span>{label}</span><strong>{value}</strong><small>{note}</small><small className={`kpi-change ${delta.tone}`}>{delta.text}</small></article>; })}</div>
    {report.payments && <section className="business-panel kpi-discounts"><h3>Payments by method</h3><p>Customer bills including tax</p>{([['cash', 'Cash'], ['card', 'Card'], ['qr', 'QR']] as const).map(([key, label]) => { const row = report.payments![key]; return <div className="business-row" key={key}><span>{label}<small>{row.receipts} receipts · {report.gross_cents ? Math.round(row.gross_cents / report.gross_cents * 100) : 0}%</small></span><b>{money(row.gross_cents)}</b></div>; })}</section>}
    {report.discounts.length > 0 && <section className="business-panel kpi-discounts"><h3>Discounts by type</h3>{report.discounts.map(d => <div className="business-row" key={d.label}><span>{d.label}<small>{d.receipts} receipts</small></span><b>{money(d.discount_cents)}</b></div>)}</section>}
  </>;
}

function ShareBars({ title, note, rows }: { title: string; note: string; rows: Share[] }) {
  const total = rows.reduce((n, r) => n + r.revenue_cents, 0);
  return <section className="business-panel"><h3>{title}</h3><p>{note}</p>
    {rows.map(r => <div className="kpi-share" key={r.name}><div><span>{r.name}<small>{r.qty} sold</small></span><b>{money(r.revenue_cents)} · {total ? Math.round(r.revenue_cents / total * 100) : 0}%</b></div><progress value={r.revenue_cents} max={Math.max(1, total)} aria-label={`${r.name} share of item sales`}/></div>)}
    {!rows.length && <p>No items sold in this period.</p>}
  </section>;
}

export function WhatSells({ report }: { report: BusinessReport }) {
  const [ranking, setRanking] = useState<Ranking>('sales'), [all, setAll] = useState(false);
  const ranked = rankItems(report.topItems, ranking);
  return <div className="kpi-sells">
    <section className="business-panel kpi-best"><h3>Best sellers</h3><p>{report.from} — {report.to} · item sales before receipt discounts and tax</p><RankingControl value={ranking} onChange={setRanking}/>
      <ol>{ranked.slice(0, all ? ranked.length : 10).map(item => <li className="business-row" key={item.name}><span>{item.name}<small>{item.qty} sold</small></span><b>{money(item.revenue_cents)}</b></li>)}</ol>
      {!ranked.length && <p>No items sold in this period.</p>}
      {ranked.length > 10 && <button type="button" className="btn small" onClick={() => setAll(!all)}>{all ? 'Show top 10' : `Show all ${ranked.length} items`}</button>}
    </section>
    <ShareBars title="Kitchen vs bar" note="Where the item sales were prepared" rows={report.stations}/>
    <ShareBars title="Menu categories" note="Item sales by menu category" rows={report.categories}/>
  </div>;
}

export function BusiestHours({ report }: { report: BusinessReport }) {
  const [measure, setMeasure] = useState<'net_sales_cents' | 'receipts'>('net_sales_cents');
  const active = report.heatmap.flatMap(day => day.map((cell, hour) => cell.receipts ? hour : -1)).filter(h => h >= 0);
  if (!active.length) return <p className="empty">No paid receipts in this period.</p>;
  const hours = Array.from({ length: Math.max(...active) - Math.min(...active) + 1 }, (_, i) => Math.min(...active) + i);
  const max = Math.max(1, ...report.heatmap.flat().map(cell => cell[measure]));
  const format = (n: number) => measure === 'receipts' ? `${n} receipts` : money(n);
  const peak = report.heatmap.flatMap((day, d) => day.map((cell, h) => ({ d, h, value: cell[measure] }))).sort((a, b) => b.value - a.value)[0];
  return <section className="business-panel kpi-heat-panel">
    <div className="kpi-heat-heading"><div><h3>Busiest hours</h3><p>Paid receipts by weekday and hour, Manila time · busiest: {WEEKDAYS[peak.d]} {hourLabel(peak.h)} ({format(peak.value)})</p></div>
      <div className="ranking-controls" role="group" aria-label="Busiest hours measure">{([['net_sales_cents', 'Net sales'], ['receipts', 'Receipts']] as const).map(([key, label]) => <button key={key} type="button" className={`btn small ${measure === key ? 'primary' : ''}`} aria-pressed={measure === key} onClick={() => setMeasure(key)}>{label}</button>)}</div></div>
    <div className="kpi-heat-scroll"><table className="kpi-heatmap"><thead><tr><th scope="col"><span className="sr-only">Weekday</span></th>{hours.map(h => <th scope="col" key={h}>{hourLabel(h)}</th>)}</tr></thead>
      <tbody>{WEEKDAYS.map((day, d) => <tr key={day}><th scope="row">{day}</th>{hours.map(h => { const value = report.heatmap[d][h][measure]; return <td key={h} title={`${day} ${hourLabel(h)}: ${format(value)}`} style={{ '--heat': value ? 0.12 + value / max * 0.88 : 0 } as CSSProperties}><span className="sr-only">{format(value)}</span></td>; })}</tr>)}</tbody></table></div>
    <div className="kpi-heat-legend"><small>Less</small><i/><small>More</small></div>
  </section>;
}

// Opens as a spreadsheet: one row per day, whole business and table service side by side.
export function downloadCsv(report: BusinessReport, tables: { date: string; guests_served: number; paid_visits: number; net_sales_cents: number }[]) {
  const peso = (cents: number) => (cents / 100).toFixed(2);
  const rows = [['Date', 'Net sales (PHP)', 'Paid receipts', 'Average receipt (PHP)', 'Discounts (PHP)', 'Tax (PHP)', 'Voided receipts', 'Voided (PHP)', 'Table net sales (PHP)', 'Table visits paid', 'Guests served']];
  for (const day of report.daily) {
    const t = tables.find(row => row.date === day.date);
    rows.push([day.date, peso(day.net_sales_cents), String(day.receipts), day.average_receipt_cents == null ? '' : peso(day.average_receipt_cents), peso(day.discount_cents), peso(day.tax_cents), String(day.void_count), peso(day.void_cents), t ? peso(t.net_sales_cents) : '', t ? String(t.paid_visits) : '', t ? String(t.guests_served) : '']);
  }
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob(['﻿' + rows.map(r => r.join(',')).join('\r\n')], { type: 'text/csv;charset=utf-8' }));
  link.download = `rairock-kpi-${report.from}-to-${report.to}.csv`;
  link.click(); setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

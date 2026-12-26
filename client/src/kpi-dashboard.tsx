import { useEffect, useState } from 'react';
import { api } from './tables/shared';
import './kpi-dashboard.css';
import { RairockBusinessOverview } from './owner-overview';
import { BusiestHours, SalesPerformance, WhatSells, change, downloadCsv, money, type BusinessReport } from './kpi-range';

type Average = { count: number; average_minutes: number | null };
type Metrics = { visits: number; paid_visits: number; guests_served: number; net_sales_cents: number; average_spend_cents: number | null } & Record<string, any>;
type Report = Metrics & { daily: (Metrics & { date: string })[]; previous: Metrics; previousFrom: string; previousTo: string };
const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Manila' });
const shift = (date: string, days: number) => new Date(Date.parse(`${date}T12:00:00Z`) + days * 86400000).toISOString().slice(0, 10);
const timings = [['preparation', 'Kitchen preparation'], ['arrival_to_order', 'Arrival to first order'], ['eating', 'Eating duration'], ['bill_to_payment', 'Bill request to payment'], ['occupancy', 'Table occupancy']];

export function KpiDashboard() {
  const [range, setRange] = useState({ from: shift(today(), -6), to: today() });
  const [draft, setDraft] = useState(range), [report, setReport] = useState<Report | null>(null), [business, setBusiness] = useState<BusinessReport | null>(null);
  const [error, setError] = useState(''), [businessError, setBusinessError] = useState(''), [loading, setLoading] = useState(true), [refresh, setRefresh] = useState(0);
  useEffect(() => {
    let active = true, sequence = 0;
    // `live`: a fresh look while the figures are on the screen. They stay there meanwhile, also when it doesn't get through.
    const load = async (live = false) => {
      const request = ++sequence; if (!live) { setLoading(true); setError(''); setBusinessError(''); }
      const [tables, sales] = await Promise.allSettled([api(`/api/admin/table-metrics?from=${range.from}&to=${range.to}`), api<BusinessReport>(`/api/admin/kpi?from=${range.from}&to=${range.to}`)]);
      if (!active || request !== sequence) return;
      if (live && (tables.status === 'rejected' || sales.status === 'rejected')) return;
      if (live) { setError(''); setBusinessError(''); }
      if (tables.status === 'fulfilled') setReport({ ...tables.value, daily: Array.isArray(tables.value.daily) ? tables.value.daily : [], previous: tables.value.previous ?? {} });
      else { setError((tables.reason as Error).message); setReport(null); }
      if (sales.status === 'fulfilled') setBusiness(sales.value);
      else { setBusinessError((sales.reason as Error).message); setBusiness(null); }
      setLoading(false);
    };
    void load();
    // Months of sales aren't added up again after every order: Refresh does that.
    const fresh = () => void load(true), short = Date.parse(range.to) - Date.parse(range.from) <= 31 * 86400000;
    if (short) window.addEventListener('rairock.live', fresh);
    return () => { active = false; window.removeEventListener('rairock.live', fresh); };
  }, [range.from, range.to, refresh]);
  const preset = (days: number) => { const next = { from: shift(today(), 1 - days), to: today() }; setDraft(next); setRange(next); };
  return <section className="panel kpi-dashboard" aria-labelledby="kpi-title" aria-busy={loading}>
    <header className="kpi-heading"><div><span className="kpi-eyebrow">RaiRock Seafoods · owner's overview</span><h1 id="kpi-title">KPI dashboard</h1><p>Know what sells. Keep service moving. Make every table count.</p></div><button className="btn" onClick={() => setRefresh(n => n + 1)}>Refresh dashboard</button></header>
    <RairockBusinessOverview refresh={refresh}/>
    <h2 className="kpi-service-heading">Performance over time</h2>
    <form className="kpi-controls" onSubmit={e => { e.preventDefault(); setRange({ ...draft }); }}>
      <div className="dining-actions">{[[1, 'Today'], [7, 'Last 7 days'], [30, 'Last 30 days'], [90, 'Last 90 days']].map(([days, label]) => <button className="btn small" type="button" key={days} onClick={() => preset(Number(days))}>{label}</button>)}</div>
      <label>From<input type="date" required value={draft.from} max={draft.to} onChange={e => setDraft({ ...draft, from: e.target.value })}/></label><label>Through<input type="date" required value={draft.to} min={draft.from} max={today()} onChange={e => setDraft({ ...draft, to: e.target.value })}/></label><button className="btn primary">Apply dates</button>
      <button type="button" className="btn" disabled={!business} onClick={() => business && downloadCsv(business, report?.daily ?? [])}>Download CSV</button>
    </form>
    {loading && <p role="status">Updating dashboard…</p>}
    {!loading && <>
      <p className="kpi-period">{range.from} — {range.to}{business ? ` · compared with ${business.previousFrom} — ${business.previousTo}` : ''}</p>
      {businessError && <p role="alert">{businessError} Reconnect and refresh to retry.</p>}
      {business && <>
        <h3 className="kpi-subheading">Sales · all tills</h3>
        <SalesPerformance report={business}/>
        <div className="kpi-charts"><Trend title="Daily net sales" rows={business.daily} field="net_sales_cents" format={money}/><Trend title="Daily paid receipts" rows={business.daily} field="receipts" format={String}/></div>
        <h3 className="kpi-subheading">What sells</h3>
        <WhatSells report={business}/>
        <BusiestHours report={business}/>
      </>}
      <h2 className="kpi-service-heading">Table service performance</h2>
      {error && <p role="alert">{error} Reconnect and refresh to retry.</p>}
      {report && <>
        <div className="kpi-cards">{[['net_sales_cents', 'Table net sales', money(report.net_sales_cents)], ['guests_served', 'Guests served', report.guests_served], ['average_spend_cents', 'Spend per guest', report.average_spend_cents == null ? '—' : money(report.average_spend_cents)], ['paid_visits', 'Paid visits', report.paid_visits]].map(([key, label, value]) => { const delta = change(report[key], report.previous[key]); return <article className="kpi-card" key={key}><span>{label}</span><strong>{value}</strong><small className={`kpi-change ${delta.tone}`}>{delta.text}</small></article>; })}</div>
        {!report.visits && <p className="empty">No table visits in this period. Complete a table order to populate this section.</p>}
        <div className="kpi-charts"><Trend title="Daily table net sales" rows={report.daily} field="net_sales_cents" format={money}/><Trend title="Daily guests served" rows={report.daily} field="guests_served" format={String}/></div>
        <h3 className="kpi-subheading">Service times</h3><div className="kpi-times">{timings.map(([key, label]) => { const value: Average = report[key] ?? { count: 0, average_minutes: null }; const before: Average = report.previous[key] ?? { count: 0, average_minutes: null }; const delta = change(value.average_minutes, before.average_minutes, true); return <article className="kpi-card" key={key}><span>{label}</span><strong>{value.average_minutes == null ? '—' : `${value.average_minutes.toFixed(1)} min`}</strong><small>{value.count} complete samples</small><small className={`kpi-change ${delta.tone}`}>{delta.text}</small></article>; })}</div>
      </>}
      <details><summary>Daily figures and calculation notes</summary><div className="table-wrap"><table><thead><tr><th>Date</th><th>Net sales</th><th>Paid receipts</th><th>Discounts</th><th>Voided</th><th>Table net sales</th><th>Guests served</th></tr></thead><tbody>{(business?.daily ?? report?.daily ?? []).map(row => { const t = report?.daily.find(d => d.date === row.date), b = business?.daily.find(d => d.date === row.date); return <tr key={row.date}><td>{row.date}</td><td>{b ? money(b.net_sales_cents) : '—'}</td><td>{b?.receipts ?? '—'}</td><td>{b ? money(b.discount_cents) : '—'}</td><td>{b ? money(b.void_cents) : '—'}</td><td>{t ? money(t.net_sales_cents) : '—'}</td><td>{t?.guests_served ?? '—'}</td></tr>; })}</tbody></table></div>
        <p>All dates are Asia/Manila. <b>Sales · all tills</b> covers table and takeout receipts (and any from the retired barista till), dated when each receipt was rung up; net sales are after discounts and exclude tax, and voided receipts are counted separately. Item and category sales are before receipt discounts and tax. Kitchen vs bar splits kitchen food from drinks served by the waiter. A green change is an improvement: more sales, or fewer discounts, voids and minutes. Table parties are grouped by seating date. Duration averages include only complete timestamp pairs; eating and bill-request times are not collected in this workflow. Offline activity appears after synchronization. Sales are revenue, not profit.</p></details>
    </>}
  </section>;
}
function Trend({ title, rows, field, format }: { title: string; rows: Record<string, any>[]; field: string; format: (value: number) => string }) {
  if (!rows.length) return <figure className="kpi-trend"><figcaption>{title}</figcaption><p>Daily figures unavailable from this server.</p></figure>;
  const max = Math.max(1, ...rows.map(row => row[field]));
  return <figure className="kpi-trend"><figcaption>{title}</figcaption><small>Peak: {format(Math.max(0, ...rows.map(row => row[field])))}</small><svg viewBox="0 0 600 160" role="img" aria-label={`${title} from ${rows[0]?.date} through ${rows.at(-1)?.date}. Exact values in daily figures below.`} preserveAspectRatio="none"><line x1="0" y1="150" x2="600" y2="150" stroke="currentColor" opacity=".2"/>{rows.map((row, i) => <rect key={row.date} x={i * 600 / rows.length + 1} y={150 - row[field] / max * 140} width={Math.max(0.5, 600 / rows.length - 2)} height={row[field] / max * 140} rx="2"><title>{row.date}: {format(row[field])}</title></rect>)}</svg><div className="kpi-axis"><small>{rows[0]?.date}</small><small>{rows.at(-1)?.date}</small></div></figure>;
}

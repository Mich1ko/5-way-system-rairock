import { useEffect, useState } from 'react';
import { api } from './tables/shared';

const money = (value: number) => new Intl.NumberFormat('en-PH', { style: 'currency', currency: 'PHP', maximumFractionDigits: 0 }).format(value / 100);
const read = (url:string) => api(url);
export function RairockBusinessOverview({ refresh }: { refresh: number }) {
  const [data, setData] = useState<any>({}), [errors, setErrors] = useState<string[]>([]), [at, setAt] = useState('');
  useEffect(() => {
    let active = true, sequence = 0;
    const load = async () => {
      const request = ++sequence;
      const values = await Promise.allSettled(['/api/admin/day', '/api/tables', '/api/admin/inventory'].map(read));
      if (!active || request !== sequence) return;
      const result: any = {}, failures: string[] = [];
      values.forEach((value, i) => { if (value.status === 'fulfilled') result[['sales', 'tables', 'stock'][i]] = value.value; else failures.push(value.reason.message); });
      setData(result); setErrors(failures); setAt(new Date().toLocaleTimeString('en-PH', { timeZone: 'Asia/Manila', hour: '2-digit', minute: '2-digit' }));
    };
    void load(); const interval = window.setInterval(load, 60000);
    window.addEventListener('rairock.live', load); window.addEventListener('dining.business', load);
    return () => { active = false; clearInterval(interval); window.removeEventListener('rairock.live', load); window.removeEventListener('dining.business', load); };
  }, [refresh]);
  const { sales, tables = [], stock } = data;
  const active = tables.filter((t:any)=>t.party);
  const occupied = active.length, percent = tables.length ? Math.round(occupied / tables.length * 100) : 0;
  const orders: any[] = sales?.orders?.filter((o: any) => o.status === 'paid') ?? [];
  const net = orders.reduce((sum, o) => sum + o.subtotal_cents - (o.discount_cents ?? 0), 0);
  const hours = Array.from({ length: 24 }, (_, hour) => orders.filter(o => new Date(Date.parse(o.created_at) + 8 * 3600000).getUTCHours() === hour).reduce((n, o) => n + o.total_cents, 0));
  const max = Math.max(1, ...hours), low = stock?.items?.filter((i: any) => i.low) ?? [];
  const queue=orders.filter(o=>['new','preparing'].includes(o.kitchen_status)).map(o=>({...o,state:o.kitchen_status}));
  const sorted=[...active].sort((a,b)=>a.party.seated_at.localeCompare(b.party.seated_at));
  return <div className="rairock-overview">
    <div className="overview-caption"><h2>Trading today <small>{sales?.date ?? ''} · Asia/Manila</small></h2><span>{at ? `Updated ${at}` : 'Loading business activity…'}</span></div>
    {errors.length > 0 && <p role="alert">{errors.join('. ')}. Use Refresh dashboard to retry.</p>}
    <div className="business-cards">
      <article><span>Net sales today</span><strong>{sales ? money(net) : '—'}</strong><small>After discounts · excludes tax</small></article>
      <article><span>Paid receipts</span><strong>{sales ? orders.length : '—'}</strong><small>Tables + counter + Barista</small></article>
      <article><span>Average receipt</span><strong>{orders.length ? money(sales.summary.gross_cents / orders.length) : '—'}</strong><small>Customer bill · includes tax</small></article>
      <article><span>Occupied tables · live</span><strong>{occupied} / {tables.length}</strong><small>Paid table orders · bill out when guests leave</small></article>
    </div>
    <div className="business-top-grid">
      <section className="business-panel hourly-panel"><h3>Sales by hour</h3><p>Paid bills today · includes tax · peak {money(Math.max(0, ...hours))}</p><div className="hour-chart" role="img" aria-label="Hourly sales in Manila time. Exact values in the hourly figures below.">{hours.map((value, hour) => <div key={hour} title={`${String(hour).padStart(2, '0')}:00 — ${money(value)}`}><i style={{ height: `${value / max * 100}%` }}/>{hour % 4 === 0 && <small>{String(hour).padStart(2, '0')}:00</small>}</div>)}</div><details><summary>Hourly figures</summary>{hours.map((value, hour) => <div className="business-row" key={hour}><span>{hour}:00</span><b>{money(value)}</b></div>)}</details></section>
      <section className="business-panel"><h3>Kitchen workload · live</h3><p>All paid tickets in progress</p>{[['Waiting', queue.filter(s => s.state === 'new').length], ['Preparing', queue.filter(s => s.state === 'preparing').length]].map(([label, value]) => <div className="workload" key={label}><div><span>{label}</span><strong>{value}</strong></div><progress value={Number(value)} max={Math.max(1, queue.length)}/></div>)}<a href="/rairock/kitchen">Open kitchen →</a></section>
      <section className="business-panel"><h3>Occupied tables · live</h3><p>Earliest seating first</p>{sorted.slice(0,5).map(t=><div className="business-row" key={t.id}><span>{t.name}<small>{t.party.guests} guests · {Math.max(0,Math.floor((Date.now()-Date.parse(t.party.seated_at))/60000))} min seated</small></span><b>{money(t.party.total_cents)}</b></div>)}{!active.length&&<p>All tables are free.</p>}<a href="#tables">Review tables →</a></section>
    </div>
    <div className="business-bottom-grid">
      <section className="business-panel occupancy-panel"><h3>Table occupancy · live</h3><div className="occupancy-ring" style={{ background: `conic-gradient(var(--accent) ${percent}%, var(--surface-2) 0)` }}><strong>{data.tables ? `${percent}%` : '—'}</strong></div><p>{occupied} of {tables.length} active tables occupied</p><small>{active.reduce((n:number,t:any)=>n+t.party.guests,0)} seated guests · released tables become available</small></section>
      <section className="business-panel"><h3>Best sellers today</h3><p>Item sales before bill discounts and tax</p>{sales?.topItems?.slice(0,5).map((item: any, i: number) => <div className="business-row" key={item.name}><em>{String(i+1).padStart(2,'0')}</em><span>{item.name}<small>{item.qty} sold</small></span><b>{money(item.revenue_cents)}</b></div>)}{!sales?.topItems?.length && <p>No items sold today yet.</p>}<a href="#performance">Explore sales trends →</a></section>
      <section className="business-panel"><h3>Protect sales</h3><div className="business-row"><span>Low-stock items<small>Restock to keep menu items available</small></span><strong className={low.length ? 'attention-number' : ''}>{stock ? low.length : '—'}</strong></div>{low.slice(0,3).map((item: any) => <div className="business-row" key={item.id}><span>{item.name}</span><b>{item.quantity} {item.unit}</b></div>)}<div className="business-row"><span>Voided today<small>Excluded from sales</small></span><b>{sales ? money(sales.summary.void_cents) : '—'}</b></div><a href="#inventory">Review inventory →</a></section>
    </div>
    <p className="business-note">Sales are revenue, not profit. Ingredient costs and operating expenses are not tracked. Live activity reflects synchronized records.</p>
  </div>;
}

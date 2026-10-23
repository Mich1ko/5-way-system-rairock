import { useEffect, useState } from 'react';
import { api } from './tables/shared';
import './pos-tools.css';

export type BestItem = { name: string; qty: number; revenue_cents: number };
export type Ranking = 'quantity' | 'sales';
export const manilaDay = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Manila' });
const shiftDay = (day: string, delta: number) => new Date(Date.parse(day + 'T12:00:00Z') + delta * 86400000).toISOString().slice(0, 10);
export const rankItems = (items: BestItem[], ranking: Ranking) => [...items].sort((a, b) =>
  (ranking === 'quantity' ? b.qty - a.qty || b.revenue_cents - a.revenue_cents : b.revenue_cents - a.revenue_cents || b.qty - a.qty) || a.name.localeCompare(b.name));
export function RankingControl({ value, onChange }: { value: Ranking; onChange: (value: Ranking) => void }) {
  return <div className="ranking-controls" role="group" aria-label="Best seller ranking">
    <button type="button" className={`btn small ${value === 'quantity' ? 'primary' : ''}`} aria-pressed={value === 'quantity'} onClick={() => onChange('quantity')}>Quantity sold</button>
    <button type="button" className={`btn small ${value === 'sales' ? 'primary' : ''}`} aria-pressed={value === 'sales'} onClick={() => onChange('sales')}>Sales value</button>
  </div>;
}
export function DailyBestSellers({ refresh }: { refresh: number }) {
  const [date, setDate] = useState(manilaDay), [ranking, setRanking] = useState<Ranking>('quantity');
  const [items, setItems] = useState<BestItem[]>([]), [error, setError] = useState(''), [loading, setLoading] = useState(true);
  const today = manilaDay();
  useEffect(() => {
    let active = true, sequence = 0;
    const load = async () => {
      const request = ++sequence;
      setLoading(true); setError('');
      try {
        const report = await api<{ topItems: BestItem[] }>(`/api/admin/day?date=${date}`);
        if (active && request === sequence) setItems(report.topItems);
      } catch (e) { if (active && request === sequence) { setItems([]); setError((e as Error).message); } }
      finally { if (active && request === sequence) setLoading(false); }
    };
    void load(); const timer = window.setInterval(load, 60000);
    window.addEventListener('rairock.live', load);
    return () => { active = false; clearInterval(timer); window.removeEventListener('rairock.live', load); };
  }, [date, refresh]);
  return <section className="business-panel daily-best-sellers" aria-label="Daily best sellers" aria-busy={loading}>
    <h3>{date === today ? 'Best sellers today' : 'Daily best sellers'}</h3>
    <div className="best-seller-dates">
      <button className="btn small" onClick={() => setDate(shiftDay(date, -1))}>Previous day</button>
      <button className="btn small" onClick={() => setDate(today)}>Today</button>
      <button className="btn small" disabled={date >= today} onClick={() => setDate(shiftDay(date, 1))}>Next day</button>
      <label>Best sellers date<input type="date" required max={today} value={date} onChange={e => { if (e.target.validity.valid && e.target.value && e.target.value <= today) setDate(e.target.value); }}/></label>
    </div>
    <p>{date} · Asia/Manila</p><RankingControl value={ranking} onChange={setRanking}/>
    <p>Item sales before receipt discounts and tax. Voids excluded.</p>
    {error ? <p role="alert">{error}</p> : loading ? <p role="status">Loading best sellers…</p> : <>
      {rankItems(items, ranking).slice(0, 5).map((item, i) => <div className="business-row" key={`${item.name}-${i}`}>
        <em>{i + 1}</em><span>{item.name}<small>{item.qty} sold</small></span>
        <b>{new Intl.NumberFormat('en-PH', { style: 'currency', currency: 'PHP' }).format(item.revenue_cents / 100)}</b>
      </div>)}
      {!items.length && <p>No items sold on {date}.</p>}
      <a href="#sales" onClick={() => window.dispatchEvent(new CustomEvent('rairock.sales-date', { detail: { date, ranking } }))}>View all</a>
    </>}
  </section>;
}

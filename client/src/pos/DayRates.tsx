import { FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../shared/api';
import { Dialog } from '../shared/ui';

type Row = { name: string; cents: number };
type Rates = { confirmed: boolean; rows: Row[] };
const pesos = (cents: number) => cents ? (cents / 100).toFixed(2) : '';

// Today's prices per 100 g. Asked for by itself at the first sign-in of the day; `open` is the cashier asking for it.
export function DayRates({ open, onOpen, onClose, notify, onSaved }: { open: boolean; onOpen: () => void; onClose: () => void; notify: (text: string) => void; onSaved: () => void }) {
  const [rows, setRows] = useState<Row[] | null>(null), [values, setValues] = useState<Record<string, string>>({}), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const call = useRef({ onOpen, onClose, notify }); call.current = { onOpen, onClose, notify };
  const show = useCallback((d: Rates) => { setRows(d.rows); setValues(Object.fromEntries(d.rows.map(r => [r.name, pesos(r.cents)]))); setError(''); }, []);
  // On sign-in, and again when a tablet left on overnight is picked up the next day. Without a connection it asks later.
  useEffect(() => {
    const check = () => { if (document.visibilityState === 'visible') void api<Rates>('/api/pos/day-rates', { redirectOnUnauthorized: false }).then(d => { if (!d.confirmed && d.rows.length) call.current.onOpen(); }).catch(() => {}); };
    check(); document.addEventListener('visibilitychange', check); window.addEventListener('online', check);
    return () => { document.removeEventListener('visibilitychange', check); window.removeEventListener('online', check); };
  }, []);
  useEffect(() => {
    if (!open) { setRows(null); return; }
    void api<Rates>('/api/pos/day-rates').then(show).catch(e => { call.current.notify((e as Error).message); call.current.onClose(); });
  }, [open, show]);
  async function save(e: FormEvent) {
    e.preventDefault(); if (!rows || busy) return;
    const rates = rows.filter(r => values[r.name] !== pesos(r.cents)).map(r => ({ name: r.name, cents: Math.round(Number(values[r.name]) * 100) }));
    if (rates.some(r => !(r.cents > 0))) return setError('Every changed price must be more than ₱0.');
    setBusy(true);
    try { await api('/api/pos/day-rates', { method: 'POST', body: { rates } }); notify(rates.length ? 'Today’s prices are saved' : 'Prices kept for today'); onSaved(); onClose(); }
    catch (err) { setError((err as Error).message); } finally { setBusy(false); }
  }
  if (!open || !rows) return null;
  return <Dialog title="Today’s prices per 100 g" onClose={onClose}><form onSubmit={save}>
    <p className="hint">Change what is different today, then save. The till works out each portion from its weight.</p>
    <div className="day-rates">{rows.map(r => <label key={r.name}>{r.name}<input type="number" inputMode="decimal" min="0.01" step="0.01" aria-label={`${r.name} price per 100 g`} value={values[r.name] ?? ''} onChange={e => setValues(v => ({ ...v, [r.name]: e.target.value }))} /></label>)}</div>
    <p className="status error" role="alert">{error}</p>
    <div className="sheet-actions"><button type="button" className="btn" onClick={onClose}>Later</button><button className="btn primary" disabled={busy}>Save today’s prices</button></div>
  </form></Dialog>;
}

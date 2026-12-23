import { FormEvent, useEffect, useState } from 'react';
import { api } from '../shared/api';
import { setSessionCode } from '../shared/staff-code';
import { InventoryWorkspace } from './InventoryWorkspace';

// The cashier's Stock tab. It always opens with the cashier's own staff code, and every count, delivery or
// reorder level saved here is recorded under that name. Leaving the tab (or Lock) forgets the code.
export function CashierStock() {
  const [name, setName] = useState<string | null>(null), [code, setCode] = useState(''), [error, setError] = useState(''), [busy, setBusy] = useState(false);
  useEffect(() => () => setSessionCode(null), []);
  async function open(e: FormEvent) {
    e.preventDefault(); if (busy) return;
    setBusy(true); setError('');
    try { const who = await api<{ name: string }>('/api/staff-codes/check', { method: 'POST', body: { code } }); setSessionCode(code); setName(who.name); }
    catch (err) { setError((err as Error).message); }
    finally { setBusy(false); setCode(''); }
  }
  const lock = () => { setSessionCode(null); setName(null); };
  if (!name) return <div className="view cashier-stock-gate"><form className="panel cashier-stock-code" onSubmit={open}>
    <h1>Stock</h1>
    <p>Enter your staff code to count stock, record a delivery, add or remove an item, or change a reorder level. Everything you save is recorded under your name.</p>
    <label>Your staff code<input className="masked" inputMode="numeric" autoComplete="off" maxLength={6} value={code} onChange={e => setCode(e.target.value.replace(/\D/g, ''))}/></label>
    {error && <p className="status error" role="alert">{error}</p>}
    <button className="btn primary big" disabled={busy || code.length < 4}>Open stock</button>
  </form></div>;
  return <div className="view cashier-stock">
    <p className="cashier-stock-who"><span>Stock changes are recorded as <strong>{name}</strong></span><button type="button" className="btn small" onClick={lock}>Lock</button></p>
    <InventoryWorkspace mode="cashier" initialTab="count"/>
  </div>;
}

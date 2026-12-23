import { useState } from 'react';
import { api } from '../shared/api';
import { money } from '../shared/format';
import type { DiningTable } from './shared';

// Move a party to a free table, and join tables for one bill (a family over several tables): Bill out on any joined
// table bills them all, and paying frees them all. The cashier moves straight away; a waiter asks the cashier.
export function TableParty({ table: t, tables, waiter, onDone }: { table: DiningTable; tables: DiningTable[]; waiter: boolean; onDone: (message: string) => void }) {
  const [moveTo, setMoveTo] = useState(''), [picks, setPicks] = useState<number[]>([]), [error, setError] = useState(''), [busy, setBusy] = useState(false);
  const floor = tables.filter(x => x.kind !== 'takeout'), group = t.group?.tables ?? [{ id: t.id, name: t.name }];
  const together = group.map(g => floor.find(x => x.id === g.id)).filter((x): x is DiningTable => !!x);
  const unpaid = together.reduce((n, x) => n + (x.party?.unpaid_cents ?? 0), 0), name = group.map(g => g.name).join(' + ');
  const free = floor.filter(x => !x.party && !x.group && x.id !== t.id);
  async function send(url: string, body: object) {
    if (busy) return;
    setBusy(true); setError('');
    try { onDone((await api<{ message: string }>(url, { method: 'POST', body })).message); }
    catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  }
  if (t.kind === 'takeout') return null;
  return <div className="table-party">
    {t.party && <div className="move-table"><label>Move this party to<select value={moveTo} onChange={e => setMoveTo(e.target.value)}><option value="">Choose a free table</option>{free.map(x => <option key={x.id} value={x.id}>{x.name} · {x.seats} seats</option>)}</select></label>
      <button type="button" className="btn" disabled={!moveTo || busy} onClick={() => void send(`/api/tables/${t.id}/move`, { toTableId: Number(moveTo) })}>{waiter ? 'Ask to move' : 'Move'}</button></div>}
    <div className="join-tables">
      {t.group && <><p className="joined-note">Joined: {name} · one bill{unpaid ? <> · <strong>{money(unpaid)}</strong> together</> : ''}</p>
        <div className="join-picks">{together.map(x => <button type="button" key={x.id} className="chip" disabled={busy} aria-label={`Take ${x.name} off the joined bill`} onClick={() => void send(`/api/tables/${x.id}/unjoin`, {})}>{x.name} ✕</button>)}<span className="hint">Tap a table to take it off the joined bill</span></div></>}
      <p className="hint">Tap the tables to bill together with {name}:</p>
      <div className="join-picks">{floor.filter(x => !group.some(g => g.id === x.id)).map(x => <button type="button" key={x.id} className={`chip ${x.party ? 'busy' : ''} ${picks.includes(x.id) ? 'active' : ''}`} aria-pressed={picks.includes(x.id)} disabled={busy} onClick={() => setPicks(p => p.includes(x.id) ? p.filter(id => id !== x.id) : [...p, x.id])}>{x.name}{x.group ? ' · joined' : ''}</button>)}</div>
      <button type="button" className="btn primary" disabled={!picks.length || busy} onClick={() => void send(`/api/tables/${t.id}/join`, { tableIds: picks })}>{picks.length ? `Join ${picks.length + group.length} tables` : 'Join tables'}</button>
    </div>
    {error && <p className="status error" role="alert">{error}</p>}
  </div>;
}

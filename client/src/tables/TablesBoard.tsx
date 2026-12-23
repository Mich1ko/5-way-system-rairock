import { useEffect, useState } from 'react';
import { money, time, kitchenLabel } from './shared';
import type { DiningTable, TableChoice } from './shared';
import { FloorMap } from './FloorMap';
import { minutesSince, tagName } from './tables';
import { TableParty } from './TableParty';

// Choose a table for the next sale, see who's sitting where, and bill a table out.
// Without canBillOut (the waiter tablet) an occupied table only offers Add an order: bill out is the cashier's.
// Takeout tabs are listed beside the map. With onTableMessage, a table can also be moved or joined with others here.
export function TablesBoard({ tables: all, chosenId, onChoose, onBillOut, onTableMessage, onTakeout, onPay, compact = false, quickSeat = false, draftIds = [], canBillOut = true }: { tables: DiningTable[]; chosenId?: number | null; onChoose: (c: TableChoice) => void; onBillOut: (t: DiningTable) => void; onTableMessage?: (message: string) => void; onTakeout?: () => void; onPay?: (id:number)=>void; compact?: boolean; quickSeat?: boolean; draftIds?: number[]; canBillOut?: boolean }) {
  const [selectedId, setSelectedId] = useState<number | null>(chosenId ?? null), [guests, setGuests] = useState(2), [tag, setTag] = useState<'vip' | 'repeat' | null>(null);
  const tables = all.filter(x => x.kind !== 'takeout'), takeouts = all.filter(x => x.kind === 'takeout' && x.party);
  const t = all.find(x => x.id === selectedId), takeout = t?.kind === 'takeout';
  useEffect(() => { setSelectedId(chosenId ?? null); }, [chosenId]);
  useEffect(() => { if (t && !t.party) { setGuests(Math.min(2, t.seats)); setTag(null); } }, [selectedId]); // eslint-disable-line react-hooks/exhaustive-deps
  const busy = tables.filter(x => x.party).length;
  // With quickSeat, one tap on a free table starts its order (2 guests by default, changed on the order screen);
  // an occupied table opens bill out, which also offers Add an order. On the waiter tablet (no bill out) it asks
  // to add an order to the same party, so the new items join that table's bill.
  const pick = (x: DiningTable) => { if (quickSeat && !x.party) onChoose({ id: x.id, name: x.name, guests: Math.min(2, x.seats), tag: null, seatedAt: new Date().toISOString() }); else {setSelectedId(x.id);if(quickSeat&&x.party){if(canBillOut)onBillOut(x);else onChoose({ id: x.id, name: x.name, guests: x.party.guests, tag: (x.party.customer_tag as any) ?? null, seatedAt: x.party.seated_at, takeout: x.kind === 'takeout' });}} };
  return <div className={`tables-board${compact ? ' compact' : ''}${quickSeat?' quick-seat':''}`}>{takeouts.length > 0 && <div className="takeout-tabs" aria-label="Takeout tabs"><strong>Takeout tabs</strong>{takeouts.map(x => <button type="button" key={x.id} className={`chip busy ${selectedId === x.id ? 'active' : ''}`} onClick={() => pick(x)}>{x.name.replace(/^Takeout · /, '')} · {money(x.party!.unpaid_cents)}{x.bill_request ? ' · bill asked' : ''}</button>)}</div>}<FloorMap tables={tables} selectedId={selectedId} onPick={pick} zoomable={quickSeat&&!compact} draftIds={draftIds}/>
    <div className="table-detail">{!t ? (quickSeat ? <div className="table-selection-guide"><h3>Table details</h3><p>{canBillOut ? 'Tap an occupied table to bill out or add an order. Tap a free table to start.' : 'Tap an occupied table to add an order. Tap a free table to start. The cashier bills tables out.'}</p><strong>{busy} of {tables.length} occupied</strong></div> : <p className="hint">{busy} of {tables.length} tables occupied. Tap a table on the map.</p>) : t.party ? <>
      <h3>{t.name} <span className="pill void">{takeout ? 'Takeout · not picked up' : 'Occupied'}</span>{t.party.customer_tag && <span className="pill">{tagName(t.party.customer_tag)}</span>}</h3>
      <p className="kitchen-progress" data-status={t.party.kitchen?.status}>{kitchenLabel(t.party.kitchen?.status)}{t.party.kitchen && t.party.kitchen.total > 0 ? ` · ${t.party.kitchen.ready}/${t.party.kitchen.total} tickets ready` : ''}</p>
      <p>{takeout ? 'Ordered' : 'Seated'} {time(t.party.seated_at)} · {minutesSince(t.party.seated_at)} min{t.party.guests ? ` · ${t.party.guests} guests` : ''}</p>
      <ul className="table-receipts">{t.party.receipts.map(r=><li key={r.id}><span>#{r.label} <small>{r.status==='open'?'Unpaid':'Paid'} - {time(r.created_at)}</small></span><strong>{money(r.total_cents)}</strong></li>)}</ul>
      <p className="table-bill-so-far">Bill so far <strong>{money(t.party.total_cents)}</strong>{(t.party.unpaid_cents??0)>0?<small>{money(t.party.unpaid_cents)} unpaid</small>:<small>Paid</small>}</p>
      <div className="sheet-actions">{canBillOut&&<button className="btn primary" onClick={()=>onBillOut(t)}>Bill out / Pay & print</button>}<button className={`btn${canBillOut?'':' primary'}`} onClick={() => onChoose({ id: t.id, name: t.name, guests: t.party!.guests, tag: (t.party!.customer_tag as any) ?? null, seatedAt: t.party!.seated_at, takeout })}>Add an order to {t.name}</button></div>
      {onTableMessage && !takeout && <details className="table-party-box"><summary>Move or join tables{t.group ? ` · joined with ${t.group.tables.filter(g => g.id !== t.id).map(g => g.name).join(', ')}` : ''}</summary><TableParty key={t.id} table={t} tables={all} waiter={!canBillOut} onDone={onTableMessage}/></details>}
    </> : <>
      <h3>{t.name} <span className="pill ready">Free</span> <span className="hint">{t.seats} seats</span></h3>
      <div className="table-form"><span>Guests</span><span className="qty"><button type="button" aria-label="One fewer guest" onClick={() => setGuests(g => Math.max(1, g - 1))}>−</button><span>{guests}</span><button type="button" aria-label="One more guest" onClick={() => setGuests(g => Math.min(50, g + 1))}>+</button></span>
        {(['vip', 'repeat'] as const).map(v => <button type="button" key={v} className={`chip ${tag === v ? 'active' : ''}`} aria-pressed={tag === v} onClick={() => setTag(tag === v ? null : v)}>{tagName(v)}</button>)}</div>
      {chosenId === t.id && <p className="hint">Ordering for {t.name}. Add items, then complete the sale.</p>}<div className="sheet-actions"><button className="btn primary" onClick={() => onChoose({ id: t.id, name: t.name, guests, tag, seatedAt: new Date().toISOString() })}>{chosenId === t.id ? 'Update guests' : `Seat at ${t.name}`}</button></div>
    </>}{onTakeout && <button className="link" onClick={onTakeout}>No table · takeout</button>}</div>
    {!compact && <div className="table-chips" aria-label="All tables">{tables.map(x => <button key={x.id} className={`chip ${x.party ? 'busy' : ''} ${selectedId === x.id ? 'active' : ''}`} onClick={() => pick(x)}>{x.name}{x.group ? ' 🔗' : ''}{x.party ? ` · ${minutesSince(x.party.seated_at)}m` : ''}</button>)}</div>}
  </div>;
}

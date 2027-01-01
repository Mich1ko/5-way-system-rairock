import { useState } from 'react';
import { api } from '../shared/api';
import { ownerTellsKitchen } from '../printing/kitchen-change';
import { money } from '../shared/format';
import type { Line, MenuItem, Order } from '../shared/types';
import { Dialog } from '../shared/ui';
import { portionLabel } from '../../../sale-portions.js';
import PortionEditor from '../portion-editor';
import DiscountEditor from '../discount-editor';
import { totals } from '../../../dining-domain.js';
import { discountAfterEdit, discountGiven } from '../../../table-bill.js';

// Preserve each receipt line separately: two portions of one dish can have different weights/prices.
export function ReceiptEditor({ order, menu, onClose, onSaved, notify }: {
  order: Order; menu: MenuItem[]; onClose: () => void; onSaved: () => void; notify: (s: string) => void;
}) {
  const [lines, setLines] = useState<Line[]>(() => order.items.map(i => ({ ...i })));
  const unpaid = order.status === 'open';
  const [adding, setAdding] = useState(''), [saving, setSaving] = useState(false);
  const [portion, setPortion] = useState<{ item: MenuItem; index?: number } | null>(null);
  const [discount, setDiscount] = useState(() => JSON.parse(order.discount_json ?? 'null'));
  const [discountOpen, setDiscountOpen] = useState(false);
  const subtotal = lines.reduce((n, i) => n + i.qty * (i.unit_price_cents ?? 0), 0);
  const taxBase = order.subtotal_cents - (order.discount_cents ?? 0);
  const taxRate = taxBase > 0 ? order.tax_cents / taxBase : 0;
  let total = 0, error = '';
  try { total = totals({ discount: discountAfterEdit(discount, order.items, lines), submissions: [{ lines }] }, taxRate).total_cents; } catch (e) { error = (e as Error).message; }
  const add = () => {
    const item = menu.find(m => m.id === Number(adding)); if (!item) return;
    if (item.pricing_mode === 'weight') setPortion({ item });
    else setLines(v => [...v, { menu_item_id: item.id, name: item.name, qty: 1, unit_price_cents: item.price_cents }]);
    setAdding('');
  };
  async function save() {
    setSaving(true);
    try {
      const result = await api(`/api/orders/${order.id}`, { method: 'PATCH', body: { expectedVersion: order.version, discount,
        items: lines.map(i => ({ id: i.id, menuItemId: i.menu_item_id, qty: i.qty, unitPriceCents: i.unit_price_cents,
          discountEligibleQty:i.discount_eligible_qty,note:i.note, weightValue: i.weight_value, weightUnit: i.weight_unit, manualPrice: i.manual_price === 1, ...(i.piece_id ? { pieceId: i.piece_id } : {}) })) } });
      const said = unpaid ? `Order updated · now ${money(result.order.total_cents)}, not paid yet` : result.differenceCents > 0 ? `Receipt updated · collect ${money(result.differenceCents)}` : result.differenceCents < 0 ? `Receipt updated · give back ${money(-result.differenceCents)}` : 'Receipt updated · total unchanged';
      notify(said); void ownerTellsKitchen(order, result.order, said, notify); onSaved(); onClose();
    } catch (e) { notify((e as Error).message); } finally { setSaving(false); }
  }
  return <Dialog title={`Edit ${unpaid ? 'order' : 'receipt'} #${order.receipt_label ?? order.receipt_no}`} onClose={() => { if (!saving) onClose(); }}>
    <p className="hint">Portion weights and original prices stay with each line. Stock adjusts when you save.</p>
    <ul className="line-editor">{lines.map((i, index) => <li key={i.id ?? `new:${index}`}><span>{portionLabel(i)}</span>
      <span className="qty"><button type="button" aria-label={`One less ${portionLabel(i)}`} onClick={() => setLines(v => v.flatMap((l, n) => n !== index ? [l] : l.qty > 1 ? [{ ...l, qty: l.qty - 1, ...(l.discount_eligible_qty != null ? { discount_eligible_qty: Math.min(l.discount_eligible_qty, l.qty - 1) } : {}) }] : []))}>−</button><span>{i.qty}</span><button type="button" aria-label={`One more ${portionLabel(i)}`} onClick={() => setLines(v => v.map((l, n) => n === index ? { ...l, qty: l.piece_id ? 1 : Math.min(99, l.qty + 1) } : l))}>+</button></span>
      <strong>{money(i.qty * (i.unit_price_cents ?? 0))}</strong>{i.manual_price === 1 && <button className="link" onClick={() => setPortion({ item: menu.find(m => m.id === i.menu_item_id) ?? { id: i.menu_item_id, name: i.name ?? '', pricing_mode: 'weight', category: '', available: 1, price_cents: 0 }, index })}>Edit portion</button>}</li>)}</ul>
    <div className="add-row"><select aria-label="Add a menu item" value={adding} onChange={e => setAdding(e.target.value)}><option value="">Choose an item</option>{menu.filter(m => m.available).map(m => <option key={m.id} value={m.id}>{m.name}</option>)}</select><button className="btn" disabled={!adding} onClick={add}>Add</button></div>
    <button className="btn" onClick={() => setDiscountOpen(true)}>Discount</button>
    <dl className="totals"><dt>Subtotal</dt><dd>{money(subtotal)}</dd><dt>Total</dt><dd>{money(total)}</dd><dt>{unpaid ? total >= order.total_cents ? 'Added to the bill' : 'Off the bill' : total >= order.total_cents ? 'Collect' : 'Give back'}</dt><dd>{money(Math.abs(total - order.total_cents))}</dd></dl>
    {error && <p role="alert">{error}</p>}<div className="sheet-actions"><button className="btn ghost" disabled={saving} onClick={onClose}>Cancel</button><button className="btn primary" disabled={saving || !lines.length || !!error} onClick={() => void save()}>Save changes</button></div>
    {portion && <Dialog title="Weight / price" onClose={() => setPortion(null)}><PortionEditor item={portion.item} initial={portion.index === undefined ? undefined : lines[portion.index]} saved={portion.index !== undefined && lines[portion.index]?.id != null} taken={lines.flatMap(l => l.piece_id ? [l.piece_id] : [])} onClose={() => setPortion(null)} onSave={details => { setLines(v => portion.index === undefined ? [...v, { ...details, menu_item_id: portion.item.id, name: portion.item.name, qty: 1 }] : v.map((l, n) => n === portion.index ? { ...l, ...details, qty: details.piece_id ? 1 : l.qty } : l)); setPortion(null); }} /></Dialog>}
    {discountOpen && <Dialog title="Discount" onClose={() => setDiscountOpen(false)}><DiscountEditor discount={discountGiven(discount)} lines={lines} guests={order.guests??1} onEligibleChange={quantities=>setLines(v=>v.map((l,n)=>({...l,discount_eligible_qty:quantities[n]})))} onClose={() => setDiscountOpen(false)} onSave={d => { setDiscount(d); setDiscountOpen(false); }} /></Dialog>}
  </Dialog>;
}

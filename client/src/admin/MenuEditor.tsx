import { ItemStockDialog } from '../inventory/RecipeEditor';
import { FormEvent, useState } from 'react';
import { api } from '../shared/api';
import { money } from '../shared/format';
import { Dialog } from '../shared/ui';
import type { MenuItem } from '../shared/types';

export function MenuEditor({ menu, refresh, notify }: { menu: (MenuItem & { version?: number })[]; refresh: () => void; notify: (s: string) => void }) {
  const [query, setQuery] = useState(''), [selected, setSelected] = useState<(typeof menu)[number] | null>(null);
  const [stockItem,setStockItem]=useState<MenuItem|null>(null);
  const [mode, setMode] = useState('fixed'), [busy, setBusy] = useState(false);
  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault(); if (!selected) return;
    const f = new FormData(e.currentTarget); setBusy(true);
    try {
      await api(`/api/admin/menu/${selected.id}`, { method: 'PATCH', body: { expectedVersion: selected.version, name: f.get('name'), category: f.get('category'), pricingMode: mode,
        priceCents: mode === 'weight' ? 0 : Math.round(Number(f.get('price')) * 100), sendsToKitchen:f.get('prepStation')!=='none',prepStation:f.get('prepStation') } });
      notify('Menu item updated'); setSelected(null); refresh();
    } catch (e) { notify((e as Error).message); } finally { setBusy(false); }
  }
  return <section className="panel"><h2>Menu prices & preparation</h2><input className="search" type="search" aria-label="Find menu items to edit" placeholder="Find a menu item" value={query} onChange={e => setQuery(e.target.value)} />
    <div className="table-wrap menu-edit-list"><table><thead><tr><th>Item</th><th>Category</th><th>Price</th><th>Stock</th><th /></tr></thead><tbody>{menu.filter(m => `${m.name} ${m.category}`.toLowerCase().includes(query.toLowerCase())).map(m => <tr key={m.id}><td>{m.name}</td><td>{m.category}</td><td>{m.pricing_mode === 'weight' ? 'Portion price' : money(m.price_cents)}</td><td><button type="button" className="btn small" aria-label={`Stock for ${m.name}`} onClick={()=>setStockItem(m)}>Stock</button></td><td><button className="btn small" aria-label={`Edit ${m.name}`} onClick={() => { setSelected(m); setMode(m.pricing_mode ?? 'fixed'); }}>Edit</button></td></tr>)}</tbody></table></div>
    {stockItem&&<ItemStockDialog menuItem={stockItem} onClose={()=>setStockItem(null)} onSaved={refresh}/>}
    {selected && <Dialog title={`Edit ${selected.name}`} onClose={() => setSelected(null)}><form onSubmit={save}>
      <label>Name<input name="name" required maxLength={60} defaultValue={selected.name} /></label><label>Category<input name="category" required maxLength={30} defaultValue={selected.category} /></label>
      <label>Pricing<select value={mode} onChange={e => setMode(e.target.value)}><option value="fixed">Fixed price</option><option value="weight">Employee-entered portion price</option></select></label>
      {mode === 'fixed' && <label>Price<input name="price" type="number" min="0.01" step="0.01" required defaultValue={(selected.price_cents / 100).toFixed(2)} /></label>}
      <label>Preparation station<select name="prepStation" defaultValue={selected.prep_station??(selected.sends_to_kitchen===0?'none':'kitchen')}><option value="kitchen">Kitchen - food</option><option value="barista">Barista - drinks</option><option value="none">No preparation</option></select></label>
      <p className="hint">Existing receipts keep their original names, prices, and portion details.</p><div className="sheet-actions"><button type="button" className="btn" onClick={() => setSelected(null)}>Cancel</button><button className="btn primary" disabled={busy}>Save menu item</button></div>
    </form></Dialog>}
  </section>;
}

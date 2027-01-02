import { ItemStockDialog } from '../inventory/RecipeEditor';
import { FormEvent, useState } from 'react';
import { api } from '../shared/api';
import { money } from '../shared/format';
import { Dialog } from '../shared/ui';
import { SearchInput } from '../shared/SearchInput';
import type { MenuItem } from '../shared/types';

type AdminMenuItem = MenuItem & { version?: number; shown_description?: string };

// Only the owner adds dishes and writes their descriptions; the POS just sells them.
export function MenuEditor({ menu, refresh, notify }: { menu: AdminMenuItem[]; refresh: () => void; notify: (s: string) => void }) {
  const [query, setQuery] = useState(''), [selected, setSelected] = useState<AdminMenuItem | null>(null), [adding, setAdding] = useState(false);
  const [stockItem,setStockItem]=useState<MenuItem|null>(null);
  const [mode, setMode] = useState('fixed'), [busy, setBusy] = useState(false);
  const categories = Array.from(new Set(menu.map(m => m.category))).sort();
  const close = () => { setSelected(null); setAdding(false); };
  const fields = (f: FormData) => ({ name: f.get('name'), category: f.get('category'), pricingMode: mode,
    priceCents: Math.round(Number(f.get('price') || 0) * 100), sendsToKitchen: f.get('prepStation') !== 'none', prepStation: f.get('prepStation') });
  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget), description = String(f.get('description') ?? '').trim(); setBusy(true);
    try {
      if (adding) {
        await api('/api/admin/menu', { method: 'POST', body: { ...fields(f), description } });
        notify(`${String(f.get('name')).trim()} added to the menu`);
      } else if (selected) {
        // Only store the text when the owner changed it, so built-in descriptions keep their notes.
        const changed = description !== (selected.shown_description ?? '').trim();
        await api(`/api/admin/menu/${selected.id}`, { method: 'PATCH', body: { expectedVersion: selected.version, ...fields(f), ...(changed ? { description } : {}) } });
        notify('Menu item updated');
      }
      close(); refresh();
    } catch (e) { notify((e as Error).message); } finally { setBusy(false); }
  }
  const item = adding ? null : selected;
  return <section className="panel"><div className="panel-head"><h2>Menu prices & preparation</h2><button type="button" className="btn primary small" onClick={() => { setAdding(true); setSelected(null); setMode('fixed'); }}>+ Add dish</button></div>
    <SearchInput className="search" type="search" aria-label="Find menu items to edit" placeholder="Find a menu item" value={query} onSearch={setQuery} />
    <div className="table-wrap menu-edit-list"><table><thead><tr><th>Item</th><th>Category</th><th>Price</th><th>Stock</th><th /></tr></thead><tbody>{menu.filter(m => `${m.name} ${m.category}`.toLowerCase().includes(query.toLowerCase())).map(m => <tr key={m.id}><td>{m.name}{!m.shown_description && <small className="hint menu-no-description"> · no description</small>}</td><td>{m.category}</td><td>{m.pricing_mode === 'weight' ? (m.price_cents ? `${money(m.price_cents)} / 100 g` : 'Portion price') : money(m.price_cents)}</td><td><button type="button" className="btn small" aria-label={`Stock for ${m.name}`} onClick={()=>setStockItem(m)}>Stock</button></td><td><button className="btn small" aria-label={`Edit ${m.name}`} onClick={() => { setAdding(false); setSelected(m); setMode(m.pricing_mode ?? 'fixed'); }}>Edit</button></td></tr>)}</tbody></table></div>
    {stockItem&&<ItemStockDialog menuItem={stockItem} onClose={()=>setStockItem(null)} onSaved={refresh}/>}
    {(adding || selected) && <Dialog title={adding ? 'Add dish' : `Edit ${selected!.name}`} onClose={close}><form onSubmit={save}>
      <label>Name<input name="name" required maxLength={60} defaultValue={item?.name} autoFocus={adding} /></label>
      <label>Category<input name="category" required maxLength={30} list="admin-menu-categories" defaultValue={item?.category} /></label>
      <datalist id="admin-menu-categories">{categories.map(c => <option key={c}>{c}</option>)}</datalist>
      <label>Pricing<select value={mode} onChange={e => setMode(e.target.value)}><option value="fixed">Fixed price</option><option value="weight">By weight</option></select></label>
      {mode === 'fixed' && <label>Price<input name="price" type="number" min="0.01" step="0.01" required placeholder="0.00" defaultValue={item ? (item.price_cents / 100).toFixed(2) : undefined} /></label>}
      {mode === 'weight' && <label>Price per 100 g<input name="price" type="number" min="0" step="0.01" placeholder="Empty: the cashier types each price" defaultValue={item?.price_cents ? (item.price_cents / 100).toFixed(2) : undefined} /></label>}
      <label>Preparation station<select name="prepStation" defaultValue={item ? item.prep_station??(item.sends_to_kitchen===0?'none':'kitchen') : 'kitchen'}><option value="kitchen">Kitchen - food</option><option value="none">No preparation - drinks, served by the waiter</option></select></label>
      <label>Description (shown under “i” on the POS)<textarea name="description" rows={3} maxLength={500} placeholder="What the dish is, how it is cooked, what it comes with" defaultValue={item?.shown_description ?? ''} /></label>
      <p className="hint">{adding ? 'The dish can be sold on the POS right away.' : 'Existing receipts keep their original names, prices, and portion details.'}</p>
      <div className="sheet-actions"><button type="button" className="btn" onClick={close}>Cancel</button><button className="btn primary" disabled={busy}>{adding ? 'Add dish' : 'Save menu item'}</button></div>
    </form></Dialog>}
  </section>;
}

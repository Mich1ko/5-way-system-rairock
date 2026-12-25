import { useEffect, useRef, useState } from 'react';
import { weighedStock } from '../../../inventory-catalog.js';
import { api } from '../shared/api';
import { rid } from '../shared/format';
import type { InventoryItem, MenuItem, PrepRow, Recipe } from '../shared/types';

const isMass = (unit:string) => unit==='g'||unit==='kg';

// The dishes without a menu price: the cashier weighs each portion and types its price. Their stock must follow the
// scale, so each menu group is linked to the seafood it's cut from: 850 g sold takes 850 g out.
export function WeighedDishes({ menu, stock, recipes, onSaved, notify }: { menu:MenuItem[]; stock:InventoryItem[]; recipes:Recipe[]; onSaved:()=>void; notify:(m:string)=>void }) {
  const [choice,setChoice]=useState<Record<string,string>>({}),[busy,setBusy]=useState('');
  const weighed=menu.filter(m=>m.price_cents===0),follows=(m:MenuItem)=>recipes.some(r=>r.menu_item_id===m.id&&r.basis==='kg'&&r.qty>0);
  const groups=Array.from(new Set(weighed.map(m=>m.category))).map(category=>({ category, open:weighed.filter(m=>m.category===category&&!follows(m)&&m.stock_mode!=='untracked') })).filter(g=>g.open.length);
  if(!weighed.length)return null;
  const missing=groups.reduce((n,g)=>n+g.open.length,0),usable=stock.filter(s=>isMass(s.unit)&&s.kind!=='portion');
  async function link(category:string,id:number) {
    setBusy(category);
    try { const r=await api<{linked:string[];skipped:string[];stock:string}>('/api/inventory/weighed-links',{method:'POST',body:{category,inventoryItemId:id,operationId:rid()}}); notify(`${r.linked.length} dish${r.linked.length===1?'':'es'} now take${r.linked.length===1?'s':''} the weight sold out of ${r.stock}${r.skipped.length?`. Left as set: ${r.skipped.join(', ')}`:''}`); onSaved(); }
    catch(e) { notify((e as Error).message); } finally { setBusy(''); }
  }
  return <section className="weighed-dishes"><h3>Dishes sold by weight</h3>
    {missing?<p className="status warn">{missing} of {weighed.length} dishes sold by weight don’t take anything out of stock yet.</p>:<p className="hint">All {weighed.length} dishes sold by weight take the weight sold out of stock.</p>}
    {missing>0&&<><p className="hint">Choose the seafood each group is cut from. The weight typed or picked at the till then comes out of it, gram for gram. Prices stay as the cashier types them.</p>
      <ul>{groups.map(({category,open})=>{
        const paper=weighedStock[category],named=stock.find(s=>s.name.toLowerCase()===paper?.toLowerCase()),id=choice[category]??(named&&isMass(named.unit)?String(named.id):'');
        return <li key={category}><span><strong>{category.replace(' (By Weight)','')}</strong><small>{open.map(m=>m.name).join(', ')}</small>
            {named&&!isMass(named.unit)&&<small className="weighed-warning">{named.name} is counted in {named.unit}, so a weight can’t come off it. Remove it and add it again in g.</small>}
            {!named&&paper&&<small>Add “{paper}” in g on the stock board first, or choose another item.</small>}</span>
          <select aria-label={`Stock for ${category}`} value={id} onChange={e=>setChoice(v=>({...v,[category]:e.target.value}))}><option value="">Choose the stock…</option>{usable.map(s=><option key={s.id} value={s.id}>{s.name} ({s.unit})</option>)}</select>
          <button type="button" className="btn primary" disabled={!id||!!busy} onClick={()=>void link(category,Number(id))}>{busy===category?'Linking…':`Link ${open.length}`}</button></li>;
      })}</ul></>}
  </section>;
}

// What prepping ONE portion takes out, e.g. one Tapa uses 180 g beef. Recording "Prepped 12" takes out 12 times that.
export function PrepEditor({ stock, prep, onSaved, notify }: { stock:InventoryItem[]; prep:PrepRow[]; onSaved:()=>void; notify:(m:string)=>void }) {
  const [portionId,setPortionId]=useState(0),[rows,setRows]=useState<{id:number;qty:string}[]>([]),[adding,setAdding]=useState(''),[busy,setBusy]=useState(false);
  const portions=stock.filter(s=>s.kind==='portion'),portion=portions.find(p=>p.id===portionId);
  const pick=(id:number)=>{setPortionId(id);setAdding('');setRows(prep.filter(r=>r.portion_id===id).map(r=>({id:r.ingredient_id,qty:r.qty?String(r.qty):''})));};
  const attempt=useRef({key:'',id:''});
  useEffect(()=>{if(portionId&&!portions.some(p=>p.id===portionId))setPortionId(0);},[stock]);
  async function save() {
    if(!portion||busy)return;
    if(rows.some(r=>r.qty.trim()&&!(Number(r.qty)>=0)))return notify('Amounts must be numbers, or left blank');
    const body={expectedVersion:portion.version,ingredients:rows.map(r=>({inventoryItemId:r.id,qty:Number(r.qty)||0}))},key=portion.id+JSON.stringify(body);
    if(attempt.current.key!==key)attempt.current={key,id:rid()};
    setBusy(true);
    try { await api(`/api/inventory/prep/${portion.id}`,{method:'PUT',body:{...body,operationId:attempt.current.id}}); notify(`${portion.name} prep list saved`); onSaved(); }
    catch(e) { notify((e as Error).message); } finally { setBusy(false); }
  }
  return <section className="prep-editor"><h3>What prepping a portion uses</h3>
    <p className="hint">When the kitchen records portions as prepped, these amounts come out of stock for each one made. Leave an amount blank to link it now and enter it later.</p>
    {portions.length?<div className="recipe-pick"><select aria-label="Portion" value={portionId||''} onChange={e=>pick(Number(e.target.value))}><option value="">Choose a portion…</option>{portions.map(p=><option key={p.id} value={p.id}>{p.name}{prep.some(r=>r.portion_id===p.id)?' ✓':''}</option>)}</select></div>:<p className="hint">No stock item is set as a portion yet.</p>}
    {portion&&<><ul className="line-editor">{rows.map(r=>{const s=stock.find(x=>x.id===r.id);return <li key={r.id}><span>{s?.name}</span><span className="qty"><input inputMode="decimal" placeholder="amount" aria-label={`${s?.name} used to prep one ${portion.name}`} value={r.qty} onChange={e=>setRows(v=>v.map(x=>x.id===r.id?{...x,qty:e.target.value}:x))}/> {s?.unit}</span><button type="button" className="link danger-link" onClick={()=>setRows(v=>v.filter(x=>x.id!==r.id))}>Remove</button></li>;})}{!rows.length&&<li className="hint">Prepping {portion.name} takes nothing out yet.</li>}</ul>
      <div className="add-row"><select aria-label="Add an ingredient" value={adding} onChange={e=>setAdding(e.target.value)}><option value="">Add an ingredient…</option>{stock.filter(s=>s.kind!=='portion'&&!rows.some(r=>r.id===s.id)).map(s=><option key={s.id} value={s.id}>{s.name} ({s.unit})</option>)}</select><button type="button" className="btn" disabled={!adding} onClick={()=>{setRows(v=>[...v,{id:Number(adding),qty:''}]);setAdding('');}}>Add ingredient</button></div>
      <div className="sheet-actions"><button type="button" className="btn primary" disabled={busy} onClick={()=>void save()}>{busy?'Saving…':`Save ${portion.name} prep`}</button></div></>}
  </section>;
}

import { storageKey } from '../shared/store';
import { rid } from '../shared/format';
import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../shared/api';
import { peso } from '../shared/format';
import type { InventoryItem, MenuItem, Recipe } from '../shared/types';
import { SearchInput } from '../shared/SearchInput';
import { Dialog } from '../shared/ui';

export function ItemStockDialog({menuItem,stockItem,onClose,onSaved}:{menuItem?:Pick<MenuItem,'id'|'name'>;stockItem?:{id:number;name:string};onClose:()=>void;onSaved?:()=>void}) {
  return <Dialog title={menuItem?`Stock · ${menuItem.name}`:`Menu links · ${stockItem?.name}`} onClose={onClose}>
    <InventoryRecipeEditor initialMenuId={menuItem?.id} initialStockId={stockItem?.id} onSaved={onSaved}/>
    <div className="sheet-actions"><button type="button" className="btn" onClick={onClose}>Done</button></div>
  </Dialog>;
}

export function InventoryRecipeEditor({initialMenuId,initialStockId,onSaved}:{initialMenuId?:number;initialStockId?:number;onSaved?:()=>void}={}) {
  const [menu,setMenu]=useState<MenuItem[]>([]),[stock,setStock]=useState<InventoryItem[]>([]),[recipes,setRecipes]=useState<Recipe[]>([]);
  const [ready,setReady]=useState(false),[error,setError]=useState(''),[message,setMessage]=useState('');
  const [query,setQuery]=useState(''),[stockMenu,setStockMenu]=useState<MenuItem|null>(null);
  const load=useCallback(async()=>{
    try {
      const [menus,items,links]=await Promise.all([
        api<MenuItem[]>('/api/inventory/recipe-setup'),
        api<InventoryItem[]>('/api/inventory'),
        api<Recipe[]>('/api/inventory/recipes'),
      ]);
      setMenu(menus);setStock(items);setRecipes(links);setReady(true);setError('');
    }catch(e){setError((e as Error).message);}
  },[]);
  useEffect(()=>{
    void load();const refresh=()=>{void load();};
    window.addEventListener('inventory.refresh',refresh);window.addEventListener('online',refresh);
    return ()=>{window.removeEventListener('inventory.refresh',refresh);window.removeEventListener('online',refresh);};
  },[load]);
  return <section className="inventory-recipes">
    {error&&<p role="alert">{error} <button className="btn" onClick={()=>void load()}>Reload stock links</button></p>}
    {message&&<p role="status">{message}</p>}
    {ready?<RecipeEditor menu={menu} stock={stock} recipes={recipes} initialMenuId={initialMenuId} initialStockId={initialStockId} onSaved={()=>{void load();onSaved?.();}} notify={setMessage}/>:!error&&<p>Loading menu stock links…</p>}
    {ready&&!initialMenuId&&!initialStockId&&<section className="menu-stock-options"><h3>Stock on menu items</h3>
      <SearchInput className="search" type="search" aria-label="Find menu items for stock" placeholder="Find a menu item" value={query} onSearch={setQuery}/>
      <div className="menu-stock-list">{menu.filter(m=>`${m.name} ${m.category}`.toLowerCase().includes(query.toLowerCase())).map(m=>{
        const links=recipes.filter(r=>r.menu_item_id===m.id);
        return <article className="menu-stock-option" key={m.id}><div><strong>{m.name}</strong><small>{links.length?links.map(r=>`${r.qty} ${r.unit} ${r.name}`).join(' · '):'No automatic stock deduction configured'}</small></div><button type="button" className="btn" aria-label={`Stock for ${m.name}`} onClick={()=>setStockMenu(m)}>Stock</button></article>;
      })}</div>
    </section>}
    {stockMenu&&<ItemStockDialog menuItem={stockMenu} onClose={()=>setStockMenu(null)} onSaved={()=>void load()}/>}
  </section>;
}

// Inventory staff and owners link menu items to stock, e.g. one Sweet Corn uses 1 pcs of Corn.
export function RecipeEditor({menu,stock,recipes,onSaved,notify,initialMenuId,initialStockId}:{menu:MenuItem[];stock:InventoryItem[];recipes:Recipe[];onSaved:()=>void;notify:(m:string)=>void;initialMenuId?:number;initialStockId?:number}){
  const [menuId,setMenuId]=useState(0),[rows,setRows]=useState<{id:number;qty:string;basis:string}[]>([]),[adding,setAdding]=useState(''),[saving,setSaving]=useState(false);
  const [recipeVersion,setRecipeVersion]=useState(0);
  const [setup,setSetup]=useState<any[]>([]),[mode,setMode]=useState('recipe'); const operation=useRef<{body:string;id:string}>({body:'',id:rid()});
  const loadSetup=()=>api<any[]>('/api/inventory/recipe-setup').then(data=>{setSetup(data);return data;});useEffect(()=>{void loadSetup().catch(e=>notify((e as Error).message));},[recipes]);
  const pick=(id:number)=>{setMenuId(id);setRecipeVersion(setup.find(m=>m.id===id)?.recipe_version??0);setMode(setup.find(m=>m.id===id)?.stock_mode==='untracked'?'untracked':setup.find(m=>m.id===id)?.stock_mode==='packaged'?'packaged':'recipe');setRows(recipes.filter(r=>r.menu_item_id===id).map(r=>({id:r.inventory_item_id,qty:String(r.qty),basis:(r as any).basis??'portion'})));};
  const autoPicked=useRef(false);
  useEffect(()=>{
    if(initialMenuId&&!autoPicked.current&&setup.some(m=>m.id===initialMenuId)){autoPicked.current=true;pick(initialMenuId);}
  },[initialMenuId,setup,recipes]);
  useEffect(()=>{
    if(initialStockId&&menuId&&!recipes.some(r=>r.menu_item_id===menuId&&r.inventory_item_id===initialStockId))setAdding(String(initialStockId));
  },[initialStockId,menuId,recipes]);
  const linked=menu.filter(m=>recipes.some(r=>r.menu_item_id===m.id));
  const item=menu.find(m=>m.id===menuId);
  async function save(){const ingredients=mode==='untracked'?[]:rows.map(r=>({inventoryItemId:r.id,qty:Number(r.qty),basis:r.basis}));if(ingredients.some(i=>!(i.qty>0)))return notify('Enter an amount above zero for each stock item');setSaving(true);try{const body={ingredients,mode,expectedVersion:recipeVersion};const key=storageKey('inventory.recipe:'+menuId+':'+JSON.stringify(body));let id=localStorage.getItem(key);if(!id){id=rid();localStorage.setItem(key,id);}operation.current={body:key,id};await api(`/api/inventory/recipes/${menuId}`,{method:'PUT',body:{...body,operationId:operation.current.id}});const latest=await loadSetup();setRecipeVersion(latest.find(m=>m.id===menuId)?.recipe_version??0);notify(`${item?.name} saved`);onSaved();}catch(e){notify((e as Error).message);}finally{setSaving(false);}}
  return <div><h3>What each menu item uses</h3><p className="hint">Set how much stock ONE ordered item uses. Current stock is shown separately. Stock is deducted when the order is sent; payment and pickup do not deduct it again.</p>
    <p className="hint">{setup.filter(m=>m.stock_mode==='review').length} menu items need tracking review. No recipe amounts are inferred from the paper sheet.</p><div className="recipe-pick" hidden={!!initialMenuId}><select aria-label="Menu item" disabled={!setup.length} value={menuId||''} onChange={e=>pick(Number(e.target.value))}><option value="">Choose a menu item…</option>{Array.from(new Set(menu.map(m=>m.category))).map(c=><optgroup label={c} key={c}>{menu.filter(m=>m.category===c).map(m=><option key={m.id} value={m.id}>{m.name}{recipes.some(r=>r.menu_item_id===m.id)?' ✓':''}</option>)}</optgroup>)}</select></div>
    {item&&<><label>Tracking mode<select value={mode} onChange={e=>setMode(e.target.value)}><option value="recipe">Ingredient recipe</option><option value="packaged">Packaged / finished stock item</option><option value="untracked">Explicitly untracked</option></select></label><ul className="line-editor">{rows.map(r=>{const s=stock.find(x=>x.id===r.id);return <li key={r.id}><span>{s?.name}<small className="stock-balance-note">Current stock: {peso(s?.quantity??0)} {s?.unit}</small></span><span className="qty"><label className="stock-usage-label">{r.basis==='kg'?'Deduct for each kg ordered':'Deduct for ONE ordered item'}<input inputMode="decimal" aria-label={`${s?.name} used per ${item.name}`} value={r.qty} onChange={e=>setRows(v=>v.map(x=>x.id===r.id?{...x,qty:e.target.value}:x))}/></label> {s?.unit}<select aria-label={`Usage basis for ${s?.name}`} value={r.basis} onChange={e=>setRows(v=>v.map(x=>x.id===r.id?{...x,basis:e.target.value}:x))}><option value="portion">per ordered item (no weighing)</option><option value="kg">per kg ordered (weighed items)</option></select></span>{Number(r.qty)>0&&<small className="stock-deduction-preview">{r.basis==='kg'?`Each 1 kg ordered uses ${peso(Number(r.qty))} ${s?.unit}.`:`1 ordered item uses ${peso(Number(r.qty))} ${s?.unit}. Ordering 3 uses ${peso(Number(r.qty)*3)} ${s?.unit}.`}</small>}<button type="button" className="link danger-link" onClick={()=>setRows(v=>v.filter(x=>x.id!==r.id))}>Remove</button></li>;})}{!rows.length&&<li className="hint">Selling {item.name} doesn’t change stock yet.</li>}</ul>
      <div className="add-row"><select aria-label="Add a stock item" value={adding} onChange={e=>setAdding(e.target.value)}><option value="">Add a stock item…</option>{stock.filter(s=>!rows.some(r=>r.id===s.id)).map(s=><option key={s.id} value={s.id}>{s.name} ({s.unit})</option>)}</select><button type="button" className="btn" disabled={!adding} onClick={()=>{setRows(v=>[...v,{id:Number(adding),qty:'1',basis:'portion'}]);setAdding('');}}>Add</button></div>
      <div className="sheet-actions"><button className="btn primary" disabled={saving||!recipeVersion} onClick={()=>void save()}>{saving?'Saving…':`Save ${item.name}`}</button></div></>}
    {!initialMenuId&&linked.length>0&&<><h3>Linked to stock</h3><ul className="recipe-list">{linked.map(m=><li key={m.id}><button className="link" onClick={()=>pick(m.id)}>{m.name}</button><span className="hint">{recipes.filter(r=>r.menu_item_id===m.id).map(r=>`${peso(r.qty)} ${r.unit} ${r.name}`).join(' · ')}</span></li>)}</ul></>}
  </div>;
}

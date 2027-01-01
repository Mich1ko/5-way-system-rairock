import { FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../shared/api';
import { rid } from '../shared/format';
import { Dialog } from '../shared/ui';
import { stockText, stockView } from './CountSheet';

export type Stock = { id:number; name:string; category:string; unit:string; quantity:number; threshold:number; version:number; low:boolean; conversions:Record<string,number>; needsCount:boolean; unit_open:boolean;
  kind:'ingredient'|'portion'|'supply'; by_piece:number; pieces:{count:number;grams:number}|null; used_in:string[]; prep_uses:string[]; updated_by?:string|null; updated_at:string;
  days?:{date:string;rs:number;in:number;out:number;adjustment:number}[] };
type Piece = { id:number; grams:number };
const grams = (n:number) => `${n.toLocaleString('en-PH')} g`;
export const isMass = (unit:string) => unit==='g'||unit==='kg';

// The stock in the order of the paper sheets. Tapping an item opens everything that can be done with it.
export function StockBoard({ items, categories, pending, open, setup }: { items:Stock[]; categories:string[]; pending:(category:string)=>string[]; open:(item:Stock)=>void; setup:(category:string,name:string)=>void }) {
  const sections=categories.map(c=>({ name:c, list:items.filter(i=>i.category===c), waiting:pending(c) })).filter(s=>s.list.length||s.waiting.length);
  return <div className="stock-board">
    {sections.map(s=><section className="stock-section" key={s.name}><h3>{s.name}{s.list.length>0&&<small> {s.list.length}</small>}</h3>
      {s.list.length>0&&<div className="stock-list">{s.list.map(i=><button type="button" className={`stock-item ${i.low?'low':''}`} key={i.id} aria-label={i.name} aria-describedby={`stock-${i.id}`} onClick={()=>open(i)}>
        <span className="si-name">{i.name}</span>
        <strong className="si-qty">{i.quantity<0?'Needs count':i.needsCount&&i.quantity===0?'Not counted':stockText(i.quantity,i.unit)}</strong>
        <span className="si-meta" id={`stock-${i.id}`}>{i.low&&<b>Low · reorder below {stockText(i.threshold,i.unit)}. </b>}{i.pieces&&`${i.pieces.count} piece${i.pieces.count===1?'':'s'}. `}{i.needsCount&&(i.quantity===0?`Counted in ${stockView(0,i.unit).unit}. `:'Not counted yet. ')}{i.used_in.length?`For ${i.used_in.length>3?`${i.used_in.slice(0,3).join(', ')} and ${i.used_in.length-3} more`:i.used_in.join(', ')}`:i.kind==='supply'?'Supply':'No dish takes this out yet'}</span>
      </button>)}</div>}
      {s.waiting.length>0&&<details className="stock-waiting"><summary>{s.waiting.length} on the paper sheet, not set up yet</summary><div>{s.waiting.map(n=><button type="button" className="btn small" key={n} onClick={()=>setup(s.name,n)}>{n}</button>)}</div></details>}
    </section>)}
    {!sections.length&&<p className="empty">No stock items match.</p>}
  </div>;
}

const KINDS:Record<string,[string,string]> = {
  received:['IN · Received','A delivery came in'], prepped:['IN · Prepped','Made more; takes out their ingredients'], count:['RS · Count','How much is there now'],
  used:['OUT · Used','Used outside an order'], waste:['OUT · Waste','Spoiled or thrown away'],
};

// One item: record a delivery, a count, portions prepped, usage or waste, and reach its other settings.
export function StockDialog({ item, owner, operationId, onChanged, onClose, onLinks, onReorder, onSettings, onRemove }: {
  item:Stock; owner:boolean; operationId:(body:unknown)=>string; onChanged:(message:string,close:boolean)=>void; onClose:()=>void;
  onLinks:()=>void; onReorder:()=>void; onSettings:()=>void; onRemove:()=>void;
}) {
  const kinds=[...(item.by_piece?[]:[item.kind==='portion'?'prepped':'received']),'count','used','waste',...(item.kind==='portion'?['received']:[])];
  const [now,setNow]=useState(item),[kind,setKind]=useState(kinds[0]),[amount,setAmount]=useState(''),[unit,setUnit]=useState(stockView(0,item.unit).unit),[busy,setBusy]=useState(false),[error,setError]=useState('');
  // The balance stays as it was when this opened, even if live updates arrive. A retry after a lost reply must send the
  // same version, or it would count as a new entry and be added twice. A real conflict offers Refresh instead.
  const metric:Record<string,number>={kg:1000,g:1,L:1000,mL:1};
  const factor=unit===now.unit?1:now.conversions[unit]??metric[unit]/metric[now.unit];
  const converted=Math.round(Number(amount)*factor*1000)/1000;
  const after=Math.round((kind==='count'?converted:now.quantity+(kind==='received'||kind==='prepped'?converted:-converted))*1000)/1000;
  const units=Array.from(new Set([now.unit,...Object.keys(now.conversions),...(isMass(now.unit)?['g','kg']:['L','mL'].includes(now.unit)?['L','mL']:[])]));
  const needsReason=['count','used','waste'].includes(kind);
  async function save(e:FormEvent<HTMLFormElement>) {
    e.preventDefault(); if(busy)return;
    const f=new FormData(e.currentTarget),body={expectedVersion:now.version,kind,amount:Number(amount),unit,note:f.get('note')};
    setBusy(true);
    try { await api(`/api/inventory/${now.id}/stock`,{method:'POST',body:{...body,operationId:operationId({...body,itemId:now.id})}}); onChanged(`${now.name}: stock saved`,true); }
    catch(err) { setError((err as Error).message); } finally { setBusy(false); }
  }
  async function refresh() { try { const rows=await api<Stock[]>('/api/inventory'),fresh=rows.find(i=>i.id===now.id); if(fresh)setNow(fresh); setError(''); } catch(e) { setError((e as Error).message); } }
  const form=<form onSubmit={save}>
    <div className="stock-kinds" role="radiogroup" aria-label="Action">{kinds.map(k=><label key={k}><input type="radio" name="kind" value={k} aria-label={KINDS[k][0]} checked={kind===k} onChange={()=>setKind(k)}/><span>{KINDS[k][0]}<small>{KINDS[k][1]}</small></span></label>)}</div>
    <div className="stock-amount"><label>{kind==='count'?'Actual stock remaining':'Amount'}<input name="amount" value={amount} onChange={e=>setAmount(e.target.value)} type="number" min={kind==='count'?0:0.001} step="0.001" required/></label>
      <label>Unit<select name="unit" value={unit} onChange={e=>setUnit(e.target.value)}>{units.map(u=><option key={u}>{u}</option>)}</select></label></div>
    {Object.keys(now.conversions).length>0&&<p className="hint">{Object.entries(now.conversions).map(([u,n])=>`1 ${u} = ${n} ${now.unit}`).join(' · ')}</p>}
    <p className="stock-after" aria-live="polite">{amount&&Number.isFinite(converted)?<>After saving: <strong>{stockText(after,now.unit)}</strong></>:kind==='count'?'A count replaces the recorded stock.':'Orders already take their stock out. Don’t enter them here.'}</p>
    <label>{needsReason?'Reason':'Delivery reference or note (optional)'}<input name="note" required={needsReason} maxLength={200}/></label>
    {error&&<p role="alert">{error} <button type="button" className="link" onClick={()=>void refresh()}>Refresh recorded balance</button></p>}
    <button className="btn primary" disabled={busy}>{busy?'Saving…':'Save movement'}</button>
  </form>;
  return <Dialog title={now.name} className="stock-dialog" onClose={()=>{if(!busy)onClose();}}>
    <p className="stock-uses">In stock: <strong>{now.quantity<0?'Needs count':now.needsCount&&now.quantity===0?'Not counted yet':stockText(now.quantity,now.unit)}</strong> · reorder below {stockText(now.threshold,now.unit)}<br/>
      {now.used_in.length?`Used in: ${now.used_in.join(', ')}`:'No dish takes this out yet.'}
      {now.kind==='portion'&&<><br/>Prepping takes out: {now.prep_uses.length?now.prep_uses.join(', '):'nothing linked yet'}</>}</p>
    {now.by_piece?<><PiecesPanel item={now} operationId={operationId} onChanged={(fresh,message)=>{setNow(fresh);onChanged(message,false);}}/>
      <details className="stock-waiting"><summary>Count, or take out by total weight</summary>{form}</details></>:form}
    <div className="stock-more"><button type="button" className="btn" aria-label={`Menu links for ${now.name}`} onClick={onLinks}>Menu links</button>
      {owner?<button type="button" className="btn" onClick={onSettings}>Settings</button>:<button type="button" className="btn" aria-label={`Reorder level for ${now.name}`} onClick={onReorder}>Reorder level</button>}
      <button type="button" className="btn danger-outline" aria-label={`Remove ${now.name}`} onClick={onRemove}>Remove item</button></div>
  </Dialog>;
}

const REASONS:[string,boolean][] = [['Spoiled',false],['Staff meal',false],['Counted wrong',true]];

// Each fish or cut weighed when it comes in. The till then offers these pieces, so nobody weighs it a second time.
function PiecesPanel({ item, operationId, onChanged }: { item:Stock; operationId:(body:unknown)=>string; onChanged:(fresh:Stock,message:string)=>void }) {
  const [pieces,setPieces]=useState<Piece[]|null>(null),[count,setCount]=useState(''),[weights,setWeights]=useState<string[]>([]),[counted,setCounted]=useState(false);
  const [picked,setPicked]=useState<Piece|null>(null),[reason,setReason]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState('');
  const load=useCallback(()=>api<{pieces:Piece[]}>(`/api/inventory/${item.id}/pieces`).then(r=>setPieces(r.pieces)).catch(e=>setError((e as Error).message)),[item.id]);
  useEffect(()=>{void load();},[load,item.version]);
  const n=Math.min(100,Number(count)||0),ready=n>0&&weights.length===n&&weights.every(w=>Number(w)>=1);
  const howMany=(text:string)=>{const value=text.replace(/\D/g,'').slice(0,3),size=Math.min(100,Number(value)||0);setCount(value);setWeights(w=>Array.from({length:size},(_,i)=>w[i]??''));};
  const total=(pieces??[]).reduce((t,p)=>t+p.grams,0),recorded=Math.round(item.quantity*(item.unit==='kg'?1000:1)*1000)/1000;
  // Reused when the same save is retried, so a lost reply can't add the pieces twice.
  const attempt=useRef({key:'',id:''});
  async function send(url:string,body:object,message:string) {
    if(busy)return; setBusy(true); setError('');
    const key=url+JSON.stringify(body); if(attempt.current.key!==key)attempt.current={key,id:rid()};
    try { const r=await api<{item:Stock;pieces:Piece[]}>(url,{method:'POST',body:{...body,operationId:attempt.current.id}}); setPieces(r.pieces); howMany(''); setPicked(null); setReason(''); setCounted(false); onChanged(r.item,message); }
    catch(e) { setError((e as Error).message); } finally { setBusy(false); }
  }
  async function match() {
    if(busy)return; const body={expectedVersion:item.version,kind:'count',amount:total,unit:'g',note:'Matched to the weighed pieces'}; setBusy(true); setError('');
    try { onChanged(await api<Stock>(`/api/inventory/${item.id}/stock`,{method:'POST',body:{...body,operationId:operationId({...body,itemId:item.id})}}),`${item.name}: stock matched to its pieces`); }
    catch(e) { setError((e as Error).message); } finally { setBusy(false); }
  }
  return <div className="pieces-panel">
    <h3>Pieces in stock: {pieces?`${pieces.length}${pieces.length?` · ${grams(total)}`:''}`:'…'}</h3>
    {pieces&&pieces.length>0&&<div className="piece-list">{pieces.map(p=><button type="button" key={p.id} className={`chip ${picked?.id===p.id?'active':''}`} aria-pressed={picked?.id===p.id} onClick={()=>setPicked(picked?.id===p.id?null:p)}>{grams(p.grams)}</button>)}</div>}
    {pieces&&pieces.length===0&&recorded>=1&&<p className="hint">{grams(recorded)} is recorded but not weighed piece by piece yet. Weigh those pieces in below and tick “already in the recorded stock”.</p>}
    {pieces&&pieces.length>0&&Math.abs(total-recorded)>=1&&<p className="hint">The pieces add up to {grams(total)}, but {grams(recorded)} is recorded. That’s normal after a sale typed by weight. <button type="button" className="link" disabled={busy} onClick={()=>void match()}>Set the stock to {grams(total)}</button></p>}
    {picked&&<div className="piece-out"><strong>Take out the {grams(picked.grams)} piece</strong>
      <div className="piece-list">{REASONS.map(([r])=><button type="button" key={r} className={`chip ${reason===r?'active':''}`} aria-pressed={reason===r} onClick={()=>setReason(r)}>{r}</button>)}</div>
      <label>Why it won’t be sold<input value={reason} maxLength={120} onChange={e=>setReason(e.target.value)}/></label>
      <button type="button" className="btn danger" disabled={busy||!reason.trim()} onClick={()=>void send(`/api/inventory/pieces/${picked.id}/remove`,{reason:reason.trim(),miscount:REASONS.some(([r,wrong])=>wrong&&r===reason)},`The ${grams(picked.grams)} piece was taken out`)}>Take out</button></div>}
    <label>How many pieces to weigh in?<input inputMode="numeric" value={count} placeholder="e.g. 4" onChange={e=>howMany(e.target.value)}/></label>
    {n>0&&<><div className="piece-weights">{weights.map((w,i)=><label key={i}>Piece {i+1} (grams)<input inputMode="numeric" maxLength={5} value={w} onChange={e=>{const v=e.target.value.replace(/\D/g,'');setWeights(all=>all.map((x,j)=>j===i?v:x));}}/></label>)}</div>
      <label className="piece-counted"><input type="checkbox" checked={counted} onChange={e=>setCounted(e.target.checked)}/> These are already in the recorded stock (don’t add their weight again)</label></>}
    {error&&<p role="alert">{error}</p>}
    <button type="button" className="btn primary" disabled={busy||!ready} onClick={()=>void send(`/api/inventory/${item.id}/pieces`,{expectedVersion:item.version,weights:weights.map(Number),alreadyCounted:counted},`${n} ${item.name} piece${n===1?'':'s'} saved`)}>{n?`Save ${n} piece${n===1?'':'s'}`:'Save pieces'}</button>
  </div>;
}

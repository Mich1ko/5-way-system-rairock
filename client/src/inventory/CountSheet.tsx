import { memo, useCallback, useRef, useState } from 'react';
import { api } from '../shared/api';
import { rid } from '../shared/format';
import { Dialog } from '../shared/ui';

type Row = { id:number; name:string; category:string; unit:string };
type Check = { id:number; name:string; unit:string; expected:number; entered:number };
type Saved = { saved:number; differences:{ id:number; name:string; unit:string; before:number; after:number }[] };

// Weight and volume stock is always shown and typed in the small unit (g, mL),
// so one item never appears as 4.275 in one place and 4,275 in another.
export const stockView = (n:number, unit:string) => unit==='kg' ? { n:Math.round(n*1000), unit:'g' } : unit==='L' ? { n:Math.round(n*1000), unit:'mL' } : { n, unit };
export const stockText = (n:number, unit:string) => { const v=stockView(n,unit); return `${v.n.toLocaleString('en-PH',{maximumFractionDigits:3})} ${v.unit}`; };

// One row; typing in it redraws only this row, however long the stock book is.
const CountRow = memo(function CountRow({ item, value, flagged, onType }: { item:Row; value:string; flagged:boolean; onType:(id:number,text:string)=>void }) {
  return <li className={flagged?'count-check':undefined}><label htmlFor={`count-${item.id}`}>{item.name}{flagged&&<small> Count again</small>}</label><input id={`count-${item.id}`} aria-label={`Count ${item.name}`} type="text" inputMode="decimal" autoComplete="off" value={value} onChange={e=>onType(item.id,e.target.value)}/><span className="count-unit">{stockView(0,item.unit).unit}</span></li>;
});

/** End-of-day count. Staff type what is on the shelf; the recorded balance is hidden so it is not copied. */
export function CountSheet({ all, visible, categories, onSaved }: { all:Row[]; visible:Row[]; categories:string[]; onSaved:()=>void }) {
  const [values,setValues]=useState<Record<number,string>>({}),[checks,setChecks]=useState<Check[]>([]),[asking,setAsking]=useState(false);
  const [busy,setBusy]=useState(false),[error,setError]=useState(''),[result,setResult]=useState<Saved|null>(null);
  // A retry of the same counts reuses its identifier, so a lost reply cannot save twice.
  const operation=useRef({ key:'', id:'' });
  const type=useCallback((id:number,text:string)=>{setResult(null);setValues(v=>({...v,[id]:text}));},[]);
  const typed=all.filter(i=>values[i.id]?.trim());
  const invalid=typed.filter(i=>!/^\d+(\.\d{1,3})?$/.test(values[i.id].trim()));
  async function save(confirmed:number[]) {
    if(busy||!typed.length)return;
    if(invalid.length)return setError(`Check the number for ${invalid.map(i=>i.name).join(', ')}`);
    const body={ entries:typed.map(i=>({ itemId:i.id, amount:Number(values[i.id]), unit:stockView(0,i.unit).unit })), confirmed };
    const key=JSON.stringify(body);if(operation.current.key!==key)operation.current={ key, id:rid() };
    setBusy(true);setError('');
    try {
      const saved=await api<Saved>('/api/inventory/counts',{ method:'POST', body:{ ...body, operationId:operation.current.id } });
      setResult(saved);setValues({});setChecks([]);setAsking(false);onSaved();
    } catch(e) {
      const problem=e as Error&{ code?:string; checks?:Check[] };
      if(problem.code==='COUNT_CHECK'&&problem.checks){setChecks(problem.checks);setAsking(true);}
      else setError(problem.message);
    } finally { setBusy(false); }
  }
  return <div className="count-sheet">
    <p className="hint">Type what you see on the shelf, in the unit shown. Leave a row blank to skip it. For weight items, put the container on the scale and type the grams.</p>
    {result&&<div className="count-result" role="status"><strong>Saved {result.saved} {result.saved===1?'count':'counts'}.</strong> {result.differences.length?`${result.differences.length} differed from the system:`:'All matched the system.'}{result.differences.length>0&&<ul>{result.differences.map(d=><li key={d.id}>{d.name}: {d.before<0?'needed count':stockText(d.before,d.unit)}, now {stockText(d.after,d.unit)}</li>)}</ul>}</div>}
    {categories.filter(c=>visible.some(i=>i.category===c)).map(c=><section key={c}><h3>{c}</h3><ul>{visible.filter(i=>i.category===c).map(i=><CountRow key={i.id} item={i} value={values[i.id]??''} flagged={checks.some(x=>x.id===i.id)} onType={type}/>)}</ul></section>)}
    {!visible.length&&<p className="empty">No stock items here yet. Set up rows under RS / IN / OUT first.</p>}
    {error&&<p className="status warn" role="alert">{error}</p>}
    <div className="count-actions"><span>{typed.length} of {all.length} counted</span><button type="button" className="btn primary" disabled={busy||!typed.length} onClick={()=>void save([])}>{busy?'Saving…':`Save ${typed.length} ${typed.length===1?'count':'counts'}`}</button></div>
    {asking&&<Dialog title="Count again?" onClose={()=>{if(!busy)setAsking(false);}}><p>These counts are far from what the system recorded. Check the shelf or scale once more.</p><ul className="count-check-list">{checks.map(c=><li key={c.id}><strong>{c.name}</strong>: you entered {stockText(c.entered,c.unit)}. The system expected about {stockText(c.expected,c.unit)}.</li>)}</ul><div className="sheet-actions"><button type="button" className="btn" disabled={busy} onClick={()=>setAsking(false)}>Go back and fix</button><button type="button" className="btn primary" disabled={busy} onClick={()=>void save(checks.map(c=>c.id))}>My counts are right. Save</button></div></Dialog>}
  </div>;
}

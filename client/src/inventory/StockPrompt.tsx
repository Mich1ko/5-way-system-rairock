import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Dialog } from '../shared/ui';
import { storeUrl } from '../shared/store';
import { roleFromPath } from '../shared/api';

export function resolveStockProblem(problem:any, body:any):Promise<any|null> {
  return new Promise(resolve=>{
    const host=document.createElement('div');document.body.append(host);const root=createRoot(host);
    const close=(value:any)=>{resolve(value);setTimeout(()=>{root.unmount();host.remove();},0);};
    root.render(<StockPrompt problem={problem} body={body} close={close}/>);
  });
}
function StockPrompt({problem,body,close}:{problem:any;body:any;close:(value:any)=>void}){
  const [reason,setReason]=useState(''),[password,setPassword]=useState(''),[error,setError]=useState(''),[busy,setBusy]=useState(false);
  const [returns,setReturns]=useState<any[]>(()=>problem.returns?.map((r:any)=>({...r,quantity:0}))??[]);
  const shortage=problem.code==='STOCK_SHORTAGE';
  async function submit(){
    if(!reason.trim())return setError('Enter a reason');
    if(!shortage)return close({...body,stockReturns:returns,stockReason:reason});
    setBusy(true);try{const response=await fetch(storeUrl('/api/orders/stock-approval'),{method:'POST',headers:{'Content-Type':'application/json','X-Rairock-Screen':roleFromPath()},body:JSON.stringify({request:body,password,reason})});const result=await response.json();if(!response.ok)throw new Error(result.error);close({...body,stockApprovalId:result.approvalId});}catch(e){setError((e as Error).message);}finally{setBusy(false);}
  }
  return <Dialog title={shortage?'Stock shortage — owner approval':'Confirm unused stock'} onClose={()=>{if(!busy)close(null);}}><form onSubmit={e=>{e.preventDefault();void submit();}}>
    {shortage?<><p>{problem.error}</p><p>An owner may approve this exact order if the recorded count is wrong. Negative balances remain visible for reconciliation.</p><label>Owner password<input type="password" autoComplete="current-password" required value={password} onChange={e=>setPassword(e.target.value)}/></label></>:<><p>Enter only the unused quantities that can physically return to stock. Prepared or wasted ingredients stay consumed. Zero returns is the default.</p>{returns.map((r,index)=><label key={`${r.lineId}:${r.inventoryItemId}`}>{r.name} · line {r.lineId} · up to {r.maximum} {r.unit}<input aria-label={`Return ${r.name} line ${r.lineId}`} type="number" min="0" max={r.maximum} step="0.001" value={r.quantity} required onChange={e=>setReturns(v=>v.map((x,n)=>n===index?{...x,quantity:Number(e.target.value)}:x))}/></label>)}</>}
    <label>Reason<input value={reason} maxLength={200} required onChange={e=>setReason(e.target.value)}/></label>{error&&<p role="alert">{error}</p>}<div className="sheet-actions"><button type="button" className="btn" disabled={busy} onClick={()=>close(null)}>Cancel change</button><button className="btn primary" disabled={busy}>{shortage?'Approve exception':'Confirm stock disposition'}</button></div>
  </form></Dialog>;
}

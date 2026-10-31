import { useEffect, useRef, useState } from 'react';
import { calculateTableBill } from '../../../table-bill.js';
import { portionLabel } from '../../../sale-portions.js';
import { api } from '../shared/api';
import { money, rid, time } from '../shared/format';
import { storageKey } from '../shared/store';
import { Dialog } from '../shared/ui';
import DiscountEditor from '../discount-editor';
import { dismissKeyboard } from '../tablet-input';
import NumberKeypad from '../number-keypad';
import type { DiningTable } from './shared';
import './table-bill.css';

export function hasSavedTablePayment(id:number){try{return !!localStorage.getItem(storageKey(`tablePayment.${id}`));}catch{return false;}}

export default function TableBill({table,onClose,onAdd,onPaid,onPrint,online,printingBusy}:{table:DiningTable;onClose:()=>void;onAdd:()=>void;onPaid:(result:any)=>void;onPrint:(order:any)=>void;online:boolean;printingBusy:boolean}) {
  const recoveryKey=storageKey(`tablePayment.${table.id}`);
  const [pending,setPending]=useState<any>(()=>{try{return JSON.parse(localStorage.getItem(recoveryKey)??'null');}catch{return null;}});
  const [data,setData]=useState<any>(null),[error,setError]=useState(''),[loading,setLoading]=useState(true),[busy,setBusy]=useState(false);
  const [cash,setCash]=useState(''),[discount,setDiscount]=useState<any>(undefined),[eligible,setEligible]=useState<{id:number;qty:number|null}[]>([]),[discountOpen,setDiscountOpen]=useState(false),[keypad,setKeypad]=useState(true);
  const lock=useRef(false),input=useRef<HTMLInputElement>(null);
  async function load(){setLoading(true);setError('');try{setData(await api(`/api/tables/${table.id}/bill`));setDiscount(undefined);setEligible([]);}catch(e){setError((e as Error).message);}finally{setLoading(false);}}
  useEffect(()=>{void load();},[table.id]);
  let bill:any={entries:[],total_cents:0,subtotal_cents:0,discount_cents:0,tax_cents:0,paid_cents:0},calculationError='';
  try{if(data)bill=calculateTableBill(data.orders,discount,eligible,data.taxRate);}catch(e){calculationError=(e as Error).message;}
  const lines=bill.entries.flatMap((e:any)=>e.lines),paid=Math.round(Number(cash||0)*100),change=paid-bill.total_cents;
  const frozen=busy||!!pending,unpaid=data?.orders.filter((o:any)=>o.status==='open')??[];
  async function pay(){
    if(lock.current||!online||!pending&&(!data||calculationError||paid<bill.total_cents))return;
    lock.current=true;setBusy(true);setError('');dismissKeyboard();
    const body=pending??{clientId:rid(),expectedBill:data.revision,expectedTotalCents:bill.total_cents,cashTenderedCents:unpaid.length?paid:0,...(discount===undefined?{}:{discount}),allocations:eligible};
    try{
      // Save the exact submission before taking payment. A lost response can be
      // checked after reload without charging the table twice.
      localStorage.setItem(recoveryKey,JSON.stringify(body));setPending(body);
      const result=await api(`/api/tables/${table.id}/pay-bill`,{method:'POST',body});
      localStorage.removeItem(recoveryKey);setPending(null);onPaid(result);
      if(result.receipt)onPrint(result.receipt);
    }catch(e){const problem=e as Error&{status?:number};setError(problem.message);if(problem.status&&problem.status<500){localStorage.removeItem(recoveryKey);setPending(null);}}
    finally{lock.current=false;setBusy(false);}
  }
  function printBill(){
    if(!data||calculationError)return;
    const entries=unpaid.length?unpaid:data.orders;
    onPrint({heading:unpaid.length?'BILL - UNPAID':undefined,status:unpaid.length?'open':'paid',station:'cashier',table_name:table.name,guests:table.party?.guests,created_at:new Date().toISOString(),receipt_label:entries.map((o:any)=>o.receipt_label??o.receipt_no).join(' / '),items:unpaid.length?lines:entries.flatMap((o:any)=>o.items),...(!unpaid.length?{subtotal_cents:entries.reduce((s:number,o:any)=>s+o.subtotal_cents,0),total_cents:bill.paid_cents,tax_cents:entries.reduce((s:number,o:any)=>s+o.tax_cents,0),discount_cents:entries.reduce((s:number,o:any)=>s+(o.discount_cents??0),0)}:{subtotal_cents:bill.subtotal_cents,total_cents:bill.total_cents,tax_cents:bill.tax_cents,discount_cents:bill.discount_cents}),discount_json:JSON.stringify(discount??null)});
  }
  return <Dialog title={`Bill out · ${table.name}`} onClose={()=>{if(!busy&&!discountOpen)onClose();}}>
    <div className="table-bill">
      <p className="hint bill-seating">{table.party?.guests??1} guests · seated {time(table.party?.seated_at)}</p>
      {loading&&<p role="status">Loading table bill…</p>}
      {data&&<>
        <div className="bill-orders" aria-label="Table orders">{data.orders.map((o:any)=><section className="bill-order" key={o.id}><div className="bill-order-head"><strong>#{o.receipt_label??o.receipt_no}</strong><span>{o.status==='paid'?'Paid · ':''}{time(o.ordered_at??o.created_at)}</span></div><ul>{o.items.map((i:any)=><li key={i.id}><span>{i.qty} × {portionLabel(i)}{i.note&&<small>Note: {i.note}</small>}</span><span>{money(i.qty*i.unit_price_cents)}</span></li>)}</ul></section>)}</div>
        <dl className="bill-totals"><dt>Subtotal{bill.paid_cents>0?' · unpaid orders':''}</dt><dd>{money(bill.subtotal_cents)}</dd>{bill.discount_cents>0&&<><dt>Discount</dt><dd>−{money(bill.discount_cents)}</dd></>}{bill.tax_cents>0&&<><dt>Tax</dt><dd>{money(bill.tax_cents)}</dd></>}{bill.paid_cents>0&&<><dt>Already paid</dt><dd>{money(bill.paid_cents)}</dd></>}<dt className="bill-grand">{bill.paid_cents>0?'Balance due':'Total bill'}</dt><dd className="bill-grand">{money(bill.total_cents)}</dd></dl>
        <div className="bill-tools"><button type="button" className="btn small" disabled={frozen||!unpaid.length||!!calculationError} onClick={()=>setDiscountOpen(true)}>Discount (Senior / PWD)</button><button type="button" className="btn small" disabled={busy||printingBusy||!!calculationError} onClick={printBill}>Print bill</button></div>
        {unpaid.length>0?<>
          <div className="bill-cash"><label htmlFor="bill-cash">Cash received</label><button type="button" className="link" disabled={frozen} onClick={()=>setCash('')}>Reset</button><input id="bill-cash" ref={input} inputMode={keypad?'none':'decimal'} enterKeyHint="done" autoComplete="off" placeholder="0.00" disabled={frozen} value={cash} onChange={e=>{if(/^\d{0,10}(\.\d{0,2})?$/.test(e.target.value))setCash(e.target.value);}}/></div>
          <button type="button" className="link bill-keypad-toggle" disabled={frozen} aria-expanded={keypad} onClick={()=>{const next=!keypad;dismissKeyboard();setKeypad(next);if(!next&&input.current){input.current.inputMode='decimal';input.current.focus();}}}>{keypad?'Tablet keypad':'App keypad'}</button>
          <div className={`bill-keypads${keypad?' app':''}`}>
            {keypad&&<NumberKeypad label="Bill cash keypad" value={cash} onChange={setCash} disabled={frozen}/>}
            <div className="bill-cash-shortcuts" role="group" aria-label="Bill cash shortcuts">{[1000,500,200,100,50,20,10,5,1].map(n=><button type="button" key={n} disabled={frozen} onClick={()=>{dismissKeyboard();setCash(v=>String((Math.round(Number(v||0)*100)+n*100)/100));}}>₱{n.toLocaleString('en-PH')}</button>)}<button type="button" disabled={frozen} onClick={()=>{dismissKeyboard();setCash((bill.total_cents/100).toFixed(2));}}>Exact</button></div>
          </div>
          <div className="bill-change"><span>{cash&&change<0?'Still needed':'Change'}</span><strong className={cash&&change<0?'short':''}>{cash?money(Math.abs(change)):'—'}</strong></div>
        </>:<p className="hint">All orders are paid. Finish bill out to free this table.</p>}
      </>}
      {(error||calculationError)&&<p className="status error" role="alert">{error||calculationError}</p>}
      {!online&&<p className="status warn">Connect to the server before paying or freeing this table.</p>}
      {pending&&<p className="hint">A payment was submitted. Check its result before starting another payment.</p>}
      <button type="button" className="btn primary bill-pay" disabled={busy||!online||printingBusy||!pending&&(!data||loading||!!calculationError||unpaid.length>0&&paid<bill.total_cents)} onClick={()=>void pay()}>{busy?'Saving payment…':pending?'Check payment result':unpaid.length?'Pay & print receipt':'Finish bill out · free table'}</button>
      <div className="bill-bottom"><button type="button" className="link" disabled={busy} onClick={onClose}>Close</button>{data&&!pending&&<button type="button" className="link" disabled={busy} onClick={()=>void load()}>Reload bill</button>}<button type="button" className="link" disabled={frozen} onClick={onAdd}>Add an order</button></div>
    </div>
    {discountOpen&&<Dialog title="Discount" onClose={()=>setDiscountOpen(false)}><DiscountEditor discount={discount} lines={lines} guests={table.party?.guests??1} onEligibleChange={quantities=>setEligible(lines.map((l:any,n:number)=>({id:l.id,qty:quantities[n]})))} onSave={value=>{setDiscount(value);setDiscountOpen(false);}} onClose={()=>setDiscountOpen(false)}/></Dialog>}
  </Dialog>;
}

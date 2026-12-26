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
import { forgetTablePayment, offlineTablePayment, refused, savedPaymentTable, saveOfflineTablePayment, sendTablePayment, type OfflineTablePayment } from './offline-payments';
import { NonCashPayment, PaymentMethodPicker, paymentLabel, type PaymentMethod } from '../shared/payment';
import './table-bill.css';

export function hasSavedTablePayment(id:number){try{return !!localStorage.getItem(storageKey(`tablePayment.${id}`));}catch{return false;}}

// Without a connection the bill opens from the copy this tablet last loaded (table.party.bill). The payment
// is saved here, its receipt prints marked PAID - SAVED OFFLINE, and it sends by itself once connected.
export default function TableBill({table,onClose,onAdd,onTable,onEdit,onVoid,onPaid,onPaidOffline,onPrint,online,unsent=0,initialMethod='cash'}:{table:DiningTable;unsent?:number;onClose:()=>void;onAdd:()=>void;onTable?:()=>void;onEdit?:(order:any)=>void;onVoid?:(order:any)=>void;onPaid:(result:any)=>void;onPaidOffline:(info:OfflineTablePayment)=>void;onPrint:(order:any)=>void;online:boolean;initialMethod?:PaymentMethod}) {
  // Joined tables have one bill: any of them opens it, and paying frees them all.
  const [payId]=useState(()=>savedPaymentTable(table.group?.tables.map(t=>t.id)??[table.id])??table.id);
  const recoveryKey=storageKey(`tablePayment.${payId}`);
  const [pending,setPending]=useState<any>(()=>{try{return JSON.parse(localStorage.getItem(recoveryKey)??'null');}catch{return null;}});
  const [offlinePaid,setOfflinePaid]=useState(()=>offlineTablePayment(payId));
  const [data,setData]=useState<any>(null),[savedCopy,setSavedCopy]=useState(false),[error,setError]=useState(''),[loading,setLoading]=useState(true),[busy,setBusy]=useState(false);
  // The bill itself says which tables it is for: they may have been joined a moment ago.
  const name=data?.joined!==undefined?data.joined??table.name:table.group?table.group.tables.map(t=>t.name).join(' + '):table.name;
  const [cash,setCash]=useState(''),[payMethod,setPayMethod]=useState<PaymentMethod>(initialMethod),[payRef,setPayRef]=useState(''),[discount,setDiscount]=useState<any>(undefined),[eligible,setEligible]=useState<{id:number;qty:number|null}[]>([]),[discountOpen,setDiscountOpen]=useState(false);const keypad=true; // RaiRock's own keypad is the only one for cash (the tablet keyboard switch is gone).
  const lock=useRef(false),input=useRef<HTMLInputElement>(null);
  async function load(){
    setLoading(true);setError('');
    try{setData(await api(`/api/tables/${table.id}/bill`,{timeoutMs:10_000}));setSavedCopy(false);setDiscount(undefined);setEligible([]);}
    catch(e){
      const problem=e as Error&{status?:number};
      if(!problem.status&&table.party?.bill){setData(table.party.bill);setSavedCopy(true);setDiscount(undefined);setEligible([]);}
      else setError(problem.status?problem.message:'No connection, and this tablet has no saved copy of this bill. Try again when the connection is back.');
    }finally{setLoading(false);}
  }
  useEffect(()=>{void load();},[table.id]);
  let bill:any={entries:[],total_cents:0,subtotal_cents:0,discount_cents:0,tax_cents:0,paid_cents:0},calculationError='';
  try{if(data)bill=calculateTableBill(data.orders,discount,eligible,data.taxRate);}catch(e){calculationError=(e as Error).message;}
  const lines=bill.entries.flatMap((e:any)=>e.lines),paid=Math.round(Number(cash||0)*100),change=paid-bill.total_cents,paymentReady=payMethod!=='cash'?payRef.trim().length>0:paid>=bill.total_cents;
  const frozen=busy||!!pending,unpaid=data?.orders.filter((o:any)=>o.status==='open')??[];
  async function pay(){
    if(lock.current||pending&&(!online||offlinePaid?.error)||!pending&&(!data||calculationError||unpaid.length>0&&!paymentReady))return;
    lock.current=true;setBusy(true);setError('');dismissKeyboard();
    const body=pending??{clientId:rid(),expectedBill:data.revision,expectedTotalCents:bill.total_cents,...(unpaid.length&&payMethod!=='cash'?{paymentMethod:payMethod,...(payRef.trim()?{paymentReference:payRef.trim()}:{})}:{paymentMethod:'cash',cashTenderedCents:unpaid.length?paid:0}),paidAt:new Date().toISOString(),...(discount===undefined?{}:{discount}),allocations:eligible};
    // No connection: keep the payment on this tablet, print its receipt, and let it send by itself later.
    const keepOffline=()=>{
      const info={tableId:payId,tableName:name,totalCents:bill.total_cents,paymentMethod:body.paymentMethod??'cash',cashTenderedCents:body.cashTenderedCents??0,paidAt:body.paidAt};
      saveOfflineTablePayment(info);
      if(unpaid.length)onPrint({...billPrint(),heading:'PAID - SAVED OFFLINE',status:'paid',payment_method:info.paymentMethod,payment_reference:body.paymentReference??null,...(info.paymentMethod==='cash'?{cash_tendered_cents:info.cashTenderedCents,change_cents:info.cashTenderedCents-bill.total_cents}:{})});
      onPaidOffline(info);
    };
    try{
      // Save the exact submission before taking payment. A lost response can be
      // checked after reload without charging the table twice.
      try{localStorage.setItem(recoveryKey,JSON.stringify(body));}catch{setError('This tablet could not save the payment, so it was not sent. Free some space on the tablet and try again.');return;}
      setPending(body);
      if(savedCopy&&!pending)return keepOffline();
      const result=await sendTablePayment(payId);
      setPending(null);setOfflinePaid(null);
      if(!result)return;
      onPaid(result);
      if(result.receipt)onPrint(result.receipt);
    }catch(e){
      const problem=e as Error&{status?:number};
      if(!problem.status&&!pending)return keepOffline();
      setError(problem.status?problem.message:'Still no connection. The saved payment sends by itself when the connection is back.');
      const info=offlineTablePayment(payId);
      // A refused offline payment stays saved for review: its cash is already in the drawer. So does one sent before
      // whose answer was lost, until the server itself says what became of it.
      if(info)setOfflinePaid(info);
      else if(refused(problem)||problem.status&&problem.status<500&&!pending){localStorage.removeItem(recoveryKey);setPending(null);}
    }
    finally{lock.current=false;setBusy(false);}
  }
  function discardOfflinePayment(){forgetTablePayment(payId);setPending(null);setOfflinePaid(null);setError('');void load();}
  function billPrint(){
    const entries=unpaid.length?unpaid:data.orders;
    return {heading:unpaid.length?'BILL - UNPAID':undefined,status:unpaid.length?'open':'paid',station:'cashier',table_name:name,guests:table.kind==='takeout'?undefined:table.party?.guests,created_at:new Date().toISOString(),receipt_label:entries.map((o:any)=>o.receipt_label??o.receipt_no).join(' / '),items:unpaid.length?lines:entries.flatMap((o:any)=>o.items),...(!unpaid.length?{subtotal_cents:entries.reduce((s:number,o:any)=>s+o.subtotal_cents,0),total_cents:bill.paid_cents,tax_cents:entries.reduce((s:number,o:any)=>s+o.tax_cents,0),discount_cents:entries.reduce((s:number,o:any)=>s+(o.discount_cents??0),0)}:{subtotal_cents:bill.subtotal_cents,total_cents:bill.total_cents,tax_cents:bill.tax_cents,discount_cents:bill.discount_cents}),discount_json:JSON.stringify(discount??null)};
  }
  function printBill(){
    if(!data||calculationError)return;
    onPrint(billPrint());
  }
  return <Dialog title={`Bill out · ${name}`} onClose={()=>{if(!busy&&!discountOpen)onClose();}}>
    <div className="table-bill">
      <p className="hint bill-seating">{table.kind==='takeout'?'Takeout · ordered':`${table.party?.guests??1} guests · seated`} {time(table.party?.seated_at)}{name!==table.name?' · one bill for the joined tables':''}</p>
      {unsent>0&&<p className="status warn" role="alert">{unsent===1?'An order for this table is':`${unsent} orders for this table are`} still waiting to be confirmed, and may not be on this bill. Close this, open {unsent===1?'it':'them'} under “Resume unfinished order” and check before taking payment.</p>}
      {loading&&<p role="status">Loading table bill…</p>}
      {data&&<>
        <div className="bill-orders" aria-label="Table orders">{data.orders.map((o:any)=><section className="bill-order" key={o.id}><div className="bill-order-head"><strong>#{o.receipt_label??o.receipt_no}</strong><span>{o.status==='paid'?'Paid · ':''}{time(o.ordered_at??o.created_at)}</span>{o.status==='open'&&!savedCopy&&!pending&&<span className="bill-order-actions">{onEdit&&<button type="button" className="btn small" disabled={busy||loading} aria-label={`Edit order #${o.receipt_label??o.receipt_no}`} onClick={()=>onEdit(o)}>Edit</button>}{onVoid&&<button type="button" className="btn small danger-outline" disabled={busy||loading} aria-label={`Cancel order #${o.receipt_label??o.receipt_no}`} onClick={()=>onVoid(o)}>Cancel order</button>}</span>}</div><ul>{o.items.map((i:any)=><li key={i.id}><span>{i.qty} × {portionLabel(i)}{i.note&&<small>Note: {i.note}</small>}</span><span>{money(i.qty*i.unit_price_cents)}</span></li>)}</ul></section>)}</div>
        <dl className="bill-totals"><dt>Subtotal{bill.paid_cents>0?' · unpaid orders':''}</dt><dd>{money(bill.subtotal_cents)}</dd>{bill.discount_cents>0&&<><dt>Discount</dt><dd>−{money(bill.discount_cents)}</dd></>}{bill.tax_cents>0&&<><dt>Tax</dt><dd>{money(bill.tax_cents)}</dd></>}{bill.paid_cents>0&&<><dt>Already paid</dt><dd>{money(bill.paid_cents)}</dd></>}<dt className="bill-grand">{bill.paid_cents>0?'Balance due':'Total bill'}</dt><dd className="bill-grand">{money(bill.total_cents)}</dd></dl>
        <div className="bill-tools"><button type="button" className="btn small" disabled={frozen||!unpaid.length||!!calculationError} onClick={()=>setDiscountOpen(true)}>Discount (Senior / PWD)</button><button type="button" className="btn small" disabled={busy||!!calculationError} onClick={printBill}>Print bill</button></div>
        {unpaid.length>0?<>
          <PaymentMethodPicker value={payMethod} onChange={setPayMethod} disabled={frozen}/>
          {payMethod!=='cash'?<NonCashPayment method={payMethod} totalCents={bill.total_cents} reference={payRef} onReference={setPayRef} disabled={frozen}/>:<>
          <div className="bill-cash"><label htmlFor="bill-cash">Cash received</label><button type="button" className="link" disabled={frozen} onClick={()=>setCash('')}>Reset</button><input id="bill-cash" ref={input} inputMode={keypad?'none':'decimal'} enterKeyHint="done" autoComplete="off" placeholder="0.00" disabled={frozen} value={cash} onChange={e=>{if(/^\d{0,10}(\.\d{0,2})?$/.test(e.target.value))setCash(e.target.value);}}/></div>
          
          <div className={`bill-keypads${keypad?' app':''}`}>
            {keypad&&<NumberKeypad label="Bill cash keypad" value={cash} onChange={setCash} disabled={frozen}/>}
            <div className="bill-cash-shortcuts" role="group" aria-label="Bill cash shortcuts">{[1000,500,200,100,50,20,10,5,1].map(n=><button type="button" key={n} disabled={frozen} onClick={()=>{dismissKeyboard();setCash(v=>String((Math.round(Number(v||0)*100)+n*100)/100));}}>₱{n.toLocaleString('en-PH')}</button>)}<button type="button" disabled={frozen} onClick={()=>{dismissKeyboard();setCash((bill.total_cents/100).toFixed(2));}}>Exact</button></div>
          </div>
          <div className="bill-change"><span>{cash&&change<0?'Still needed':'Change'}</span><strong className={cash&&change<0?'short':''}>{cash?money(Math.abs(change)):'—'}</strong></div>
          </>}
        </>:<p className="hint">All orders are paid. Finish bill out to free this table.</p>}
      </>}
      {(error||calculationError)&&<p className="status error" role="alert">{error||calculationError}</p>}
      {savedCopy&&!pending&&<p className="status warn">No connection: this is the bill saved on this tablet at {time(data?.as_of)}. Take the payment as usual; it sends by itself when the connection is back, and receipt numbers are given then.</p>}
      {pending&&offlinePaid&&!offlinePaid.error&&<p className="status warn">Paid {money(offlinePaid.totalCents)} by {paymentLabel(offlinePaid.paymentMethod)} at {time(offlinePaid.paidAt)} without a connection. It sends by itself when the connection is back.</p>}
      {pending&&offlinePaid?.error&&<div className="status error" role="alert"><p>The payment taken without a connection at {time(offlinePaid.paidAt)} ({money(offlinePaid.totalCents)} by {paymentLabel(offlinePaid.paymentMethod)}{(offlinePaid.paymentMethod??'cash')==='cash'?`, ${money(offlinePaid.cashTenderedCents)} cash received`:''}) was not accepted: {offlinePaid.error}</p><p>That cash is already in the drawer. Discard the saved payment, check the reloaded bill with the customer, then take the payment again using the cash already received.</p><button type="button" className="btn small" disabled={busy} onClick={discardOfflinePayment}>Discard saved payment · reload bill</button></div>}
      {pending&&!offlinePaid&&<p className="hint">A payment was submitted. Check its result before starting another payment.</p>}
      <button type="button" className="btn primary bill-pay" disabled={busy||(pending?!online||!!offlinePaid?.error:!data||loading||!!calculationError||unpaid.length>0&&!paymentReady)} onClick={()=>void pay()}>{busy?'Saving payment…':pending?offlinePaid?'Send saved payment now':'Check payment result':unpaid.length?'Pay & print receipt':'Finish bill out · free table'}</button>
      <div className="bill-bottom"><button type="button" className="link" disabled={busy} onClick={onClose}>Close</button>{data&&!pending&&<button type="button" className="link" disabled={busy} onClick={()=>void load()}>Reload bill</button>}<button type="button" className="link" disabled={frozen} onClick={onAdd}>Add an order</button>{onTable&&table.kind!=='takeout'&&<button type="button" className="link" disabled={frozen} onClick={onTable}>Move / join tables</button>}</div>
    </div>
    {discountOpen&&<Dialog title="Discount" onClose={()=>setDiscountOpen(false)}><DiscountEditor discount={discount} lines={lines} guests={table.party?.guests??1} onEligibleChange={quantities=>setEligible(lines.map((l:any,n:number)=>({id:l.id,qty:quantities[n]})))} onSave={value=>{setDiscount(value);setDiscountOpen(false);}} onClose={()=>setDiscountOpen(false)}/></Dialog>}
  </Dialog>;
}

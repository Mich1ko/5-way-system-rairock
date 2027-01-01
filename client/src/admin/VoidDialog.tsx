import { FormEvent, useState } from 'react';
import { api } from '../shared/api';
import { ownerTellsKitchen } from '../printing/kitchen-change';
import { money } from '../shared/format';
import type { Order } from '../shared/types';
import { Dialog } from '../shared/ui';

export function VoidDialog({order,onClose,onSaved,notify}:{order:Order;onClose:()=>void;onSaved:()=>void;notify:(m:string)=>void}){
  const unpaid=order.status==='open',[saving,setSaving]=useState(false);
  async function submit(e:FormEvent<HTMLFormElement>){e.preventDefault();const reason=String(new FormData(e.currentTarget).get('reason')??'').trim();if(!reason||saving)return;setSaving(true);try{const gone=await api(`/api/orders/${order.id}/void`,{method:'POST',body:{reason,expectedVersion:order.version}});const said=unpaid?`Order #${order.receipt_label??order.receipt_no} cancelled. It was not paid`:`Receipt #${order.receipt_label??order.receipt_no} voided · ${money(order.total_cents)}`;notify(said);void ownerTellsKitchen(order,gone,said,notify);onSaved();onClose();}catch(err){notify((err as Error).message);setSaving(false);}}
  return <Dialog title={`${unpaid?'Cancel order':'Void receipt'} #${order.receipt_label??order.receipt_no}`} onClose={()=>{if(!saving)onClose();}}><form onSubmit={submit}><p className="hint">{money(order.total_cents)} · {unpaid?'Nobody has paid it, so there is nothing to give back. It comes off the bill and stays on record.':'Stays on record but no longer counts as a sale.'} Drinks and dishes the kitchen hasn’t started go back into stock; what was already started stays used.</p><label>Reason<input name="reason" required maxLength={200} autoFocus/></label><div className="sheet-actions"><button type="button" className="btn ghost" disabled={saving} onClick={onClose}>{unpaid?'Keep order':'Keep receipt'}</button><button className="btn danger" disabled={saving}>{saving?'Saving…':unpaid?'Cancel order':'Void receipt'}</button></div></form></Dialog>;
}

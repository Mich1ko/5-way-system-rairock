import React, { useState } from 'react';
import { money } from './shared/format';
import { totals } from '../../dining-domain.js';

type DiscountLine = { key?: string; id?: number; name?: string; qty: number; unit_price_cents?: number; price?: number; discount_eligible_qty?: number | null };
export default function DiscountEditor({ discount, onSave, onClose, busy = false, lines = [], guests = 1, onEligibleChange }: {
  discount: any; onSave: (discount: any) => void; onClose: () => void; busy?: boolean;
  lines?: DiscountLine[]; guests?: number; onEligibleChange?: (quantities: number[]) => void;
}) {
  const [kind,setKind] = useState(discount?.kind ?? 'percent');
  const [amount,setAmount] = useState(discount ? String(discount.value / 100) : '');
  const [diners,setDiners] = useState(String(discount?.diners ?? guests));
  const [seniors,setSeniors] = useState(String(discount?.seniors ?? 1));
  const [pwd,setPwd] = useState(String(discount?.pwd ?? 0));
  const [reason,setReason] = useState(discount?.reason ?? '');
  const [eligible,setEligible] = useState(()=>lines.map(l=>l.discount_eligible_qty??l.qty));
  const shared=kind==='shared', label=Number(seniors)&&Number(pwd)?'Senior / PWD':Number(pwd)?'PWD':'Senior';
  const sharedDiscount={kind:'shared',value:Math.round(Number(amount)*100),label,diners:Number(diners),seniors:Number(seniors),pwd:Number(pwd),reason:reason||'Shared meal allocation'};
  const base=lines.reduce((sum,l,n)=>sum+(eligible[n]??l.qty)*(l.unit_price_cents??l.price??0),0);
  let preview=0,error='';
  if(shared)try{preview=totals({discount:sharedDiscount,submissions:[{lines:lines.map((l,n)=>({...l,unit_price_cents:l.unit_price_cents??l.price??0,discount_eligible_qty:eligible[n]}))}]}).discount_cents;}catch(e){error=(e as Error).message;}
  return <form className="dining-form" onSubmit={e=>{
    e.preventDefault();const f=new FormData(e.currentTarget);
    if(shared){if(error)return;onEligibleChange?.(eligible);onSave(sharedDiscount);}
    else onSave({kind,value:Math.round(Number(amount)*100),label:f.get('label'),reason});
  }}>
    <p>Choose a discount or enter an amount.</p>
    <label>Type<select name="kind" aria-label="Discount type" value={kind} onChange={e=>{setKind(e.target.value);if(e.target.value==='shared'){setAmount('20');if(!reason)setReason('Shared meal allocation');}}}><option value="percent">Percentage</option><option value="fixed">Fixed pesos</option>{lines.length>0&&onEligibleChange&&<option value="shared">Shared bill · Senior / PWD</option>}</select></label>
    <div className="discount-presets" role="group" aria-label="Quick percentage discounts">{[5,10,15,20].map(n=><button type="button" className={`chip ${kind!=='fixed'&&Number(amount)===n?'active':''}`} key={n} aria-pressed={kind!=='fixed'&&Number(amount)===n} onClick={()=>{if(kind!=='shared')setKind('percent');setAmount(String(n));}}>{n}%</button>)}</div>
    <label>Amount / percent<input name="amount" type="number" min="0" max={kind!=='fixed'?100:undefined} step="0.01" placeholder={kind!=='fixed'?'Choose a percentage or enter one':'Enter pesos'} value={amount} onChange={e=>setAmount(e.target.value)} required/></label>
    {shared?<>
      <label>People sharing selected food<input type="number" min="1" max="999" step="1" required value={diners} onChange={e=>setDiners(e.target.value)}/></label>
      <div className="discount-diners"><label>Senior diners with ID<input type="number" min="0" max={Number(diners)||999} step="1" required value={seniors} onChange={e=>setSeniors(e.target.value)}/></label><label>PWD diners with ID<input type="number" min="0" max={Number(diners)||999} step="1" required value={pwd} onChange={e=>setPwd(e.target.value)}/></label></div>
      <p className="hint">Count each eligible person once. A person who has both IDs is one diner.</p>
      <h3>Items included in the shared discount</h3>
      <ul className="discount-items">{lines.map((l,n)=><li key={l.key??l.id??n}><span>{l.name}{eligible[n]===0&&<small>Full price · excluded</small>}</span><label>Quantity included<select aria-label={`Discount quantity for ${l.name}, line ${n+1}`} value={eligible[n]} onChange={e=>setEligible(v=>v.map((q,i)=>i===n?Number(e.target.value):q))}>{Array.from({length:l.qty+1},(_,q)=><option key={q} value={q}>{q===0?'None · full price':`${q} of ${l.qty}`}</option>)}</select></label></li>)}</ul>
      <p className="hint">Excluded food stays on this bill at full price. If a diner has an entirely separate meal, exclude that food and remove that diner from the sharing count.</p>
      <div className="discount-preview" role="status"><div>Selected food: <strong>{money(base)}</strong></div><div>{money(base)} ÷ {diners||'—'} people × {Number(seniors)+Number(pwd)} eligible × {amount||'0'}%</div><strong>Discount: {money(preview)}</strong></div>
      {error&&<p className="status error" role="alert">{error}</p>}
    </>:<label>Label<select name="label" defaultValue={discount?.label??''}><option value="">General</option><option>PWD</option><option>Senior</option></select></label>}
    <label>Reason<input name="reason" maxLength={200} value={reason} onChange={e=>setReason(e.target.value)} required/></label>
    <div className="dining-actions"><button className="btn primary" disabled={busy||!!error}>Apply discount</button><button type="button" className="btn" disabled={busy} onClick={()=>onSave(null)}>Remove discount</button><button type="button" className="btn" onClick={onClose}>Cancel</button></div>
  </form>;
}

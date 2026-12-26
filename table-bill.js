import { totals, integer } from './dining-domain.js';
import { eligibleQuantity } from './discount-scope.js';

// Largest remainders keep a table discount exact, including one-cent orders.
function allocate(amount, weights) {
  const sum=weights.reduce((a,b)=>a+BigInt(b),0n);
  if(!sum)return weights.map(()=>0);
  const parts=weights.map((w,i)=>({i,value:Number(BigInt(amount)*BigInt(w)/sum),remainder:BigInt(amount)*BigInt(w)%sum}));
  let left=amount-parts.reduce((a,p)=>a+p.value,0);
  for(const p of [...parts].sort((a,b)=>a.remainder===b.remainder?a.i-b.i:a.remainder>b.remainder?-1:1)){if(left--<=0)break;p.value++;}
  return parts.map(p=>p.value);
}

// A discount on a whole table's bill is kept on each order as its exact share, a fixed amount (`table_discount` is the
// one that was given). Once an order's food changes, that amount no longer fits it: the discount itself counts again.
export const discountGiven = (discount) => ['percent', 'shared'].includes(discount?.table_discount?.kind) ? discount.table_discount : discount;
export function discountAfterEdit(discount, before, lines) {
  if (discountGiven(discount) === discount) return discount;
  const old = new Map(before.map(i => [i.id, i]));
  const same = lines.length === before.length && lines.every(l => old.has(l.id) && ['qty', 'unit_price_cents', 'discount_eligible_qty'].every(k => (l[k] ?? null) === (old.get(l.id)[k] ?? null)));
  return same ? discount : discount.table_discount;
}

export const tableBillRevision = orders => JSON.stringify(orders.map(o=>({id:o.id,status:o.status,seated_at:o.seated_at,total:o.total_cents,discount:o.discount_json,items:o.items.map(i=>[i.id,i.qty,i.unit_price_cents,i.note,i.discount_eligible_qty])})));

export function calculateTableBill(orders, discount, allocations=[], taxRate=0) {
  const unpaid=orders.filter(o=>o.status==='open'), allLines=unpaid.flatMap(o=>o.items);
  if(!Array.isArray(allocations)||allocations.length>allLines.length)throw new Error('Invalid discount item selection');
  const selected=new Map();
  for(const a of allocations){const line=allLines.find(i=>i.id===a?.id);if(!line||selected.has(line.id))throw new Error('A discount item is missing or repeated');selected.set(line.id,eligibleQuantity(a.qty,line.qty));}
  const lines=allLines.map(i=>({...i,discount_eligible_qty:selected.has(i.id)?selected.get(i.id):i.discount_eligible_qty}));
  const subtotals=unpaid.map(o=>o.items.reduce((s,i)=>s+i.qty*i.unit_price_cents,0));
  let deductions;
  if(discount!==undefined){
    const combined=totals({discount,submissions:[{lines}]},taxRate);
    const weights=discount?.kind==='shared'?unpaid.map(o=>lines.filter(i=>o.items.some(j=>j.id===i.id)).reduce((s,i)=>s+(i.discount_eligible_qty??i.qty)*i.unit_price_cents,0)):subtotals;
    deductions=allocate(combined.discount_cents,weights);
  }
  const entries=unpaid.map((o,n)=>{
    const ownLines=lines.filter(i=>o.items.some(j=>j.id===i.id));
    const exact=discount&&(discount.kind!=='fixed'||discount.value<=subtotals[n])&&totals({discount,submissions:[{lines:ownLines}]},taxRate).discount_cents===deductions?.[n];
    const stored=discount===undefined?JSON.parse(o.discount_json??'null'):!discount?null:exact?discount:{kind:'fixed',value:deductions[n],label:discount.label==='Senior / PWD'?'Senior':discount.label,reason:discount.reason,table_discount:discount};
    return {order:o,lines:ownLines,discount:stored,...totals({discount:stored,submissions:[{lines:ownLines}]},taxRate)};
  });
  const sum=key=>entries.reduce((s,e)=>s+e[key],0);
  const paid_cents=orders.filter(o=>o.status==='paid').reduce((s,o)=>s+o.total_cents,0);
  const result={entries,subtotal_cents:sum('subtotal_cents'),discount_cents:sum('discount_cents'),tax_cents:sum('tax_cents'),total_cents:sum('total_cents'),paid_cents};
  for(const key of ['subtotal_cents','discount_cents','tax_cents','total_cents','paid_cents'])integer(result[key],key);
  return result;
}

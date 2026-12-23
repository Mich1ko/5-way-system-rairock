import { calculateTableBill, tableBillRevision } from './table-bill.js';
import { readPayment, PAYMENT_METHODS } from './payment.js';

const receiptTotal=cents=>`₱${(cents/100).toFixed(2)}`;
// Everyone at the joined tables: each table's party counted once.
const partyGuests=orders=>[...new Set(orders.map(o=>o.table_id))].reduce((n,id)=>n+Math.max(...orders.filter(o=>o.table_id===id).map(o=>o.guests??0)),0)||null;

export function registerTableBilling({app,db,requireRole,loadOrder,attachItems,logActivity,storeBroadcast,tableService,taxRate,receiptLabel,saleTime=()=>new Date().toISOString()}) {
  db.exec('CREATE TABLE IF NOT EXISTS table_bill_payments (client_id TEXT PRIMARY KEY, table_id INTEGER NOT NULL, request_json TEXT NOT NULL, result_json TEXT NOT NULL, created_at TEXT NOT NULL)');
  // Joined tables are billed together: any of them opens the bill of all.
  const current=id=>attachItems(tableService.openTableOrders(tableService.groupIds(id)));
  const allowed=(req,orders)=>req.role==='admin'||orders.every(o=>o.status==='paid'||o.station==='cashier');
  app.get('/api/tables/:id/bill',requireRole('pos'),(req,res)=>{
    const table=db.prepare('SELECT * FROM floor_tables WHERE id=? AND active=1').get(Number(req.params.id));
    if(!table)return res.status(404).json({error:'Table not found'});
    const orders=current(table.id);
    if(!orders.length)return res.status(409).json({error:'This table is already free'});
    if(!allowed(req,orders))return res.status(403).json({error:'Ask the owner to bill out orders from the other till'});
    const ids=tableService.groupIds(table.id);
    res.json({table,joined:ids.length>1?tableService.groupName(ids):null,orders,revision:tableBillRevision(orders),taxRate});
  });
  app.post('/api/tables/:id/pay-bill',requireRole('pos'),(req,res)=>{
    const id=Number(req.params.id),body=req.body??{},clientId=body.clientId;
    if(typeof clientId!=='string'||!clientId||clientId.length>100)return res.status(400).json({error:'A payment identifier is required'});
    const previous=db.prepare('SELECT * FROM table_bill_payments WHERE client_id=?').get(clientId);
    if(previous){
      if(previous.table_id!==id||previous.request_json!==JSON.stringify(body))return res.status(409).json({error:'This payment identifier was already used. Check the saved receipt.'});
      return res.json(JSON.parse(previous.result_json));
    }
    const table=db.prepare('SELECT * FROM floor_tables WHERE id=? AND active=1').get(id),orders=current(id);
    if(!table||!orders.length)return res.status(409).json({error:'This table is already free. Reload before continuing.'});
    if(!allowed(req,orders))return res.status(403).json({error:'Ask the owner to bill out orders from the other till'});
    if(body.expectedBill!==tableBillRevision(orders))return res.status(409).json({error:'The table bill changed. Reload and review it before taking payment.'});
    const ids=tableService.groupIds(id),tableName=tableService.groupName(ids);
    let bill;
    try{bill=calculateTableBill(orders,body.discount,body.allocations??[],taxRate);}catch(e){return res.status(400).json({error:e.message});}
    if(body.expectedTotalCents!==bill.total_cents)return res.status(409).json({error:'The bill total changed. Review it before taking payment.'});
    let payment;
    try{payment=readPayment(body,bill.total_cents,{shortMessage:'Cash received is less than the balance due'});}catch(e){return res.status(400).json({error:e.message});}
    // A payment taken while the till was offline keeps the time the cash was taken.
    const paidAt=saleTime(body.paidAt),now=new Date(Math.max(Date.parse(paidAt),...orders.map(o=>Date.parse(o.ordered_at??o.created_at)))).toISOString();let result;
    db.exec('SAVEPOINT pay_table_bill');
    try{
      for(const [n,e] of bill.entries.entries()){
        const o=e.order,next=db.prepare('SELECT COALESCE(MAX(CASE WHEN receipt_no>0 THEN receipt_no END),?)+1 AS next FROM orders WHERE station=?').get(o.station==='barista'?0:1000,o.station).next;
        // Cash change is recorded on the last receipt; card and QR receipts record no cash.
        const extra=payment.method==='cash'&&n===bill.entries.length-1?payment.change:0;
        db.prepare(`UPDATE orders SET status='paid',receipt_no=?,created_at=?,ordered_at=COALESCE(ordered_at,created_at),subtotal_cents=?,discount_cents=?,discount_json=?,tax_cents=?,total_cents=?,payment_method=?,payment_reference=?,cash_tendered_cents=?,change_cents=?,settlement_client_id=?,version=version+1 WHERE id=?`)
          .run(next,now,e.subtotal_cents,e.discount_cents,JSON.stringify(e.discount),e.tax_cents,e.total_cents,payment.method,payment.reference,payment.method==='cash'?e.total_cents+extra:null,payment.method==='cash'?extra:null,`${clientId}:${o.id}`,o.id);
        for(const line of e.lines)db.prepare('UPDATE order_items SET discount_eligible_qty=? WHERE id=?').run(line.discount_eligible_qty??null,line.id);
        logActivity(req,'order.paid',`Paid table bill for ${tableName} as receipt #${next}`,o.id);
      }
      for(const o of orders)db.prepare('UPDATE orders SET billed_out_at=?,billed_by_name=COALESCE(billed_by_name,?) WHERE id=?').run(now,req.staff?.name??null,o.id);
      tableService.freeTables(ids);
      const receipts=bill.entries.map(e=>loadOrder(e.order.id));
      const receipt=receipts.length?{...receipts[0],...(ids.length>1?{table_name:tableName,guests:partyGuests(orders)}:{}),receipt_label:receipts.map(receiptLabel).join(' / '),items:receipts.flatMap(o=>o.items),subtotal_cents:bill.subtotal_cents,discount_cents:bill.discount_cents,tax_cents:bill.tax_cents,total_cents:bill.total_cents,payment_method:payment.method,payment_reference:payment.reference,cash_tendered_cents:payment.tendered,change_cents:payment.change,discount_json:JSON.stringify(body.discount??(receipts.length===1?JSON.parse(receipts[0].discount_json??'null'):null))}:null;
      result={ok:true,receipt,receipts,tableId:id};
      logActivity(req,'table.billed_out',`${tableName} billed out; collected ${bill.total_cents} centavos by ${PAYMENT_METHODS[payment.method]} across ${receipts.length} unpaid orders`);
      db.prepare('INSERT INTO table_bill_payments VALUES(?,?,?,?,?)').run(clientId,id,JSON.stringify(body),JSON.stringify(result),now);
      db.exec('RELEASE pay_table_bill');
    }catch(e){db.exec('ROLLBACK TO pay_table_bill; RELEASE pay_table_bill');throw e;}
    res.locals.codeOrderId=result.receipts.at(-1)?.id??null;res.locals.codeDetail=`${tableName} · ${receiptTotal(bill.total_cents)}`;
    for(const o of result.receipts)storeBroadcast(['pos','waiter','admin','kitchen']).emit('order.updated',o);
    tableService.announceTables();res.json(result);
  });
}

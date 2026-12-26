import { totals } from './dining-domain.js';
import { eligibleQuantity } from './discount-scope.js';
import { readPayment } from './payment.js';

export function registerUnpaidOrders({app,db,requireRole,stationOf,loadOrder,attachItems,logActivity,storeBroadcast,tableService,taxRate,saleTime}) {
  const allowed = (req,order) => req.role === 'admin' || order.station === stationOf(req);
  app.get('/api/pos/unpaid', (req,res)=>{
    const orders=attachItems(db.prepare("SELECT * FROM orders WHERE status='open' AND station=? ORDER BY created_at,id").all(stationOf(req,req.query.station)));
    res.json(orders);
  });
  app.get('/api/orders/:id',requireRole('pos','waiter'),(req,res)=>{
    const order=loadOrder(Number(req.params.id));
    if(!order)return res.status(404).json({error:'Order not found'});
    if(!allowed(req,order))return res.status(403).json({error:'This order belongs to the other till'});
    res.json(order);
  });
  // Taking payment is the cashier tablet's job only (and the owner's).
  app.post(['/api/orders/:id/settle','/api/pos/pay-completed'],requireRole('pos'),(req,res)=>{
    const orderId=req.params.id ? Number(req.params.id) : db.prepare('SELECT id FROM orders WHERE client_id=?').get(req.body?.orderClientId??'')?.id;
    const order=orderId ? loadOrder(orderId) : null;
    if(!order)return res.status(404).json({error:'Order not found'});
    if(!allowed(req,order))return res.status(403).json({error:'This order belongs to the other till'});
    const {clientId,discount=null,allocations=[]}=req.body??{};
    if(typeof clientId!=='string'||!clientId||clientId.length>100)return res.status(400).json({error:'A payment identifier is required'});
    if(order.status==='paid'&&order.settlement_client_id===clientId)return res.json(order);
    if(order.status!=='open')return res.status(409).json({error:'This order is already paid or cancelled. Reload it before continuing.',code:'NOT_OPEN'});
    if(!Array.isArray(allocations)||allocations.length>order.items.length)return res.status(400).json({error:'Invalid discount item selection'});
    const seen=new Set(),quantities=new Map();
    try{
      for(const a of allocations){
        const line=a?.id!=null ? order.items.find(i=>i.id===a.id) : Number.isInteger(a?.index) ? order.items[a.index] : null;
        if(!line||seen.has(line.id))throw new Error('A discount item is missing or repeated');
        seen.add(line.id);quantities.set(line.id,eligibleQuantity(a.qty,line.qty));
      }
      const lines=order.items.map(i=>({...i,discount_eligible_qty:quantities.has(i.id)?quantities.get(i.id):i.discount_eligible_qty}));
      const bill=totals({discount,submissions:[{lines}]},taxRate);
      const payment=readPayment(req.body,bill.total_cents);
      if(req.body.expectedTotalCents!==bill.total_cents)return res.status(409).json({error:'The bill changed. Reload this order before collecting payment.'});
      const paidAt=saleTime(req.body?.createdAt,req);
      const now=new Date(Math.max(Date.parse(paidAt),Date.parse(order.ordered_at??order.created_at))).toISOString();
      db.exec('SAVEPOINT settle_order');
      try{
        const next=db.prepare('SELECT COALESCE(MAX(receipt_no),?)+1 AS next FROM orders WHERE station=? AND receipt_no>0').get(order.station==='barista'?0:1000,order.station).next;
        db.prepare(`UPDATE orders SET status='paid',receipt_no=?,created_at=?,ordered_at=COALESCE(ordered_at,created_at),
          subtotal_cents=?,discount_cents=?,discount_json=?,tax_cents=?,total_cents=?,payment_method=?,payment_reference=?,cash_tendered_cents=?,change_cents=?,settlement_client_id=?,billed_by_name=?,version=version+1 WHERE id=?`)
          .run(next,now,bill.subtotal_cents,bill.discount_cents,JSON.stringify(discount),bill.tax_cents,bill.total_cents,payment.method,payment.reference,payment.tendered,payment.change,clientId,req.staff?.name??null,order.id);
        for(const line of lines)db.prepare('UPDATE order_items SET discount_eligible_qty=? WHERE id=?').run(line.discount_eligible_qty??null,line.id);
        logActivity(req,'order.paid',`Paid completed order O-${order.id} as receipt #${next}`,order.id);
        db.exec('RELEASE settle_order');
      }catch(e){db.exec('ROLLBACK TO settle_order; RELEASE settle_order');throw e;}
      tableService.releasePaidTakeout(order.table_id);
      res.locals.codeOrderId=order.id;
      const updated=loadOrder(order.id);
      storeBroadcast(['pos','waiter','admin','kitchen']).emit('order.updated',updated);
      tableService.announceTables();res.json(updated);
    }catch(e){res.status(400).json({error:e.message});}
  });
}

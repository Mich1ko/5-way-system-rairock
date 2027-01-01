import { money } from './shared/format';
import { portionLabel } from '../../sale-portions.js';

// canPay is false on the waiter tablet: the order is sent unpaid and only the cashier takes payment.
// `notice` says why the last try wasn't saved.
export default function OrderCompletion({ tableName, lines, total, completed, saving, error, notice, onComplete, onEdit, onPrint, onPay, onTables, canPay = true }: {
  tableName: string; lines: any[]; total: number; completed: any; saving: boolean; error: string; notice?: string; canPay?: boolean;
  onComplete: () => void; onEdit: () => void; onPrint: () => void; onPay: () => void; onTables: () => void;
}) {
  return <div className="view pay-view completion-view"><section className="pay-summary"><h1>Send order · {tableName}</h1>
    <ul className="summary-lines">{lines.map((l,n)=><li key={l.key??l.id??n}><span>{l.qty} × {portionLabel(l)}{l.note&&<small className="item-preparation-note">Note: {l.note}</small>}</span><strong>{money(l.qty*(l.unit_price_cents??l.price))}</strong></li>)}</ul>
    <div className="pay-total"><span>Order total</span><strong>{money(total)}</strong></div>
    {!completed&&<button className="btn" onClick={onEdit}>Back to order</button>}
  </section><section className="panel pay-panel completion-actions">
    {completed?<><h2>Order {completed.receipt_label??'(saved offline)'} completed</h2><p className="status warn">UNPAID · {canPay?'collect payment at bill out':'the customer pays at the cashier'}</p><p>{completed.offline?'Saved on this device. Tell the kitchen directly until the connection returns.':'Saved to the server and sent to the kitchen.'}</p>
      {canPay?<><button className="btn" onClick={onPrint}>Print cashier order copy</button><button className="btn primary big" onClick={onPay}>Pay & print</button><button className="btn ghost" onClick={onTables}>Pay later · back to tables</button></>:<button className="btn primary big" onClick={onTables}>Back to tables</button>}
    </>:<><h2>Check the order before sending</h2><p>Check quantities, portion prices and preparation notes. Completing the order sends the food to the kitchen and saves it as unpaid.</p><button className="btn primary big" disabled={saving||!lines.length||!!error} onClick={onComplete}>{saving?'Sending order…':'Send order & tickets'}</button></>}
    {(error||notice)&&<p className="status error" role="alert">{error||notice}</p>}
  </section></div>;
}

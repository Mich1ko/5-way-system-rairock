import { money } from './shared/format';
import { portionLabel } from '../../sale-portions.js';

export default function OrderCompletion({ tableName, lines, total, completed, saving, error, onComplete, onEdit, onPrint, onPay, onTables }: {
  tableName: string; lines: any[]; total: number; completed: any; saving: boolean; error: string;
  onComplete: () => void; onEdit: () => void; onPrint: () => void; onPay: () => void; onTables: () => void;
}) {
  return <div className="view pay-view completion-view"><section className="pay-summary"><h1>Complete order · {tableName}</h1>
    <ul className="summary-lines">{lines.map((l,n)=><li key={l.key??l.id??n}><span>{l.qty} × {portionLabel(l)}{l.note&&<small className="item-preparation-note">Note: {l.note}</small>}</span><strong>{money(l.qty*(l.unit_price_cents??l.price))}</strong></li>)}</ul>
    <div className="pay-total"><span>Order total</span><strong>{money(total)}</strong></div>
    {!completed&&<button className="btn" onClick={onEdit}>Back to order</button>}
  </section><section className="panel pay-panel completion-actions">
    {completed?<><h2>Order {completed.receipt_label??'(saved offline)'} completed</h2><p className="status warn">UNPAID · collect payment in Step 4</p><p>{completed.offline?'Saved on this device. Tell the preparation stations directly until the connection returns.':'Saved to the server and sent to the preparation stations.'}</p>
      <button className="btn" onClick={onPrint}>Print cashier order copy</button><button className="btn primary big" onClick={onPay}>Next: Pay & print</button><button className="btn ghost" onClick={onTables}>Pay later · back to tables</button>
    </>:<><h2>Check the order before sending</h2><p>Check quantities, portion prices and preparation notes. Completing the order sends it to the preparation stations and saves it as unpaid.</p><button className="btn primary big" disabled={saving||!lines.length||!!error} onClick={onComplete}>{saving?'Sending order…':'Complete order & send tickets'}</button></>}
    {error&&<p className="status error" role="alert">{error}</p>}
  </section></div>;
}

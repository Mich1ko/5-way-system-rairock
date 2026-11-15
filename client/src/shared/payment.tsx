import { PAYMENT_METHODS } from '../../../payment.js';
import { money } from './format';
import './payment.css';

export type PaymentMethod = keyof typeof PAYMENT_METHODS;
export const paymentLabel = (method?: string | null) => PAYMENT_METHODS[(method ?? 'cash') as PaymentMethod] ?? method ?? 'Cash';

// One line for a receipt list: what was paid and how.
export function paymentSummary(o: { payment_method?: string | null; payment_reference?: string | null; cash_tendered_cents?: number | null; change_cents?: number | null }) {
  if ((o.payment_method ?? 'cash') === 'cash') return o.cash_tendered_cents != null ? `Cash ${money(o.cash_tendered_cents)} · change ${money(o.change_cents ?? 0)}` : 'Cash';
  return `Paid by ${paymentLabel(o.payment_method)}${o.payment_reference ? ` · Ref ${o.payment_reference}` : ''}`;
}

export function PaymentMethodPicker({ value, onChange, disabled }: { value: PaymentMethod; onChange: (method: PaymentMethod) => void; disabled?: boolean }) {
  return <div className="payment-methods" role="group" aria-label="Payment method">
    {(Object.keys(PAYMENT_METHODS) as PaymentMethod[]).map(method => <button type="button" key={method} className={`btn ${value === method ? 'primary' : ''}`} aria-pressed={value === method} disabled={disabled} onClick={() => onChange(method)}>{PAYMENT_METHODS[method]}</button>)}
  </div>;
}

// Card and QR are charged for the exact amount outside the till; staff confirm it went through.
// Card and QR / App payments are ready only with their reference number.
export const paymentComplete = (method: PaymentMethod, reference: string) => method === 'cash' || reference.trim().length > 0;
export function NonCashPayment({ method, totalCents, reference, onReference, disabled }: { method: Exclude<PaymentMethod, 'cash'>; totalCents: number; reference: string; onReference: (value: string) => void; disabled?: boolean }) {
  return <div className="non-cash-payment">
    <p className="non-cash-amount"><span>{method === 'card' ? 'Charge on the card terminal' : 'Customer pays by QR / app (GCash, Maya…)'}</span><strong>{money(totalCents)}</strong></p>
    <p className="hint">{method === 'card' ? 'Complete the sale only after the terminal approves the payment.' : 'Complete the sale only after you see the successful payment for this amount.'} The reference number is required: it prints on the receipt and goes in the sales report.</p>
    <label>{method === 'card' ? 'Card approval / reference number' : 'QR / app reference number'}<input value={reference} maxLength={40} autoComplete="off" enterKeyHint="done" disabled={disabled} aria-invalid={!reference.trim()} placeholder="Required" onChange={e => onReference(e.target.value)}/></label>
  </div>;
}

export function PaymentTotals({ summary }: { summary?: { cash_cents?: number; card_cents?: number; qr_cents?: number } | null }) {
  if (!summary) return null;
  return <dl className="payment-totals" aria-label="Payments by method">
    {([['Cash', summary.cash_cents], ['Card', summary.card_cents], ['QR / App', summary.qr_cents]] as const).map(([label, cents]) => <div key={label}><dt>{label}</dt><dd>{money(cents ?? 0)}</dd></div>)}
  </dl>;
}

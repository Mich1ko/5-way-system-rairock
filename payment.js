// How a bill was paid. Card and QR payments are taken on the card terminal or the customer's
// phone for the exact amount, so no cash is received and no change is given.
export const PAYMENT_METHODS = { cash: 'Cash', card: 'Card', qr: 'QR / App' };

// Reads paymentMethod, cashTenderedCents and a paymentReference (required for card and QR) (card approval code or
// QR transaction number) from a request. Without a paymentMethod the bill is cash, as before.
// cashOptional allows a cash sale that did not record the amount received.
export function readPayment(body, totalCents, { cashOptional = false, shortMessage = 'Cash received is less than the total' } = {}) {
  const method = body?.paymentMethod ?? 'cash';
  if (!Object.hasOwn(PAYMENT_METHODS, method)) throw new Error('Choose cash, card or QR as the payment method');
  const reference = body?.paymentReference;
  if (reference != null && (typeof reference !== 'string' || reference.trim().length > 40)) throw new Error('The payment reference must be 40 characters or fewer');
  // Card and QR payments need their reference number, so a payment can be traced to the terminal or the app.
  if (method !== 'cash' && !reference?.trim()) throw new Error(method === 'card' ? 'Enter the card approval / reference number' : 'Enter the QR / app reference number');
  if (method !== 'cash') return { method, reference: reference.trim(), tendered: null, change: null };
  const cash = body?.cashTenderedCents;
  if (cash == null && cashOptional) return { method, reference: null, tendered: null, change: null };
  if (!Number.isSafeInteger(cash) || cash < 0) throw new Error('Invalid cash amount');
  if (cash < totalCents) throw new Error(shortMessage);
  return { method, reference: null, tendered: cash, change: cash - totalCents };
}

// How a bill was paid. Card and QR payments are taken on the card terminal or the customer's
// phone for the exact amount, so no cash is received and no change is given.
export const PAYMENT_METHODS = { cash: 'Cash', card: 'Card', qr: 'QR' };

// Reads paymentMethod, cashTenderedCents and an optional paymentReference (card approval code or
// QR transaction number) from a request. Without a paymentMethod the bill is cash, as before.
// cashOptional allows a cash sale that did not record the amount received.
export function readPayment(body, totalCents, { cashOptional = false, shortMessage = 'Cash received is less than the total' } = {}) {
  const method = body?.paymentMethod ?? 'cash';
  if (!Object.hasOwn(PAYMENT_METHODS, method)) throw new Error('Choose cash, card or QR as the payment method');
  const reference = body?.paymentReference;
  if (reference != null && (typeof reference !== 'string' || reference.trim().length > 40)) throw new Error('The payment reference must be 40 characters or fewer');
  if (method !== 'cash') return { method, reference: reference?.trim() || null, tendered: null, change: null };
  const cash = body?.cashTenderedCents;
  if (cash == null && cashOptional) return { method, reference: null, tendered: null, change: null };
  if (!Number.isSafeInteger(cash) || cash < 0) throw new Error('Invalid cash amount');
  if (cash < totalCents) throw new Error(shortMessage);
  return { method, reference: null, tendered: cash, change: cash - totalCents };
}

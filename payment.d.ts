export const PAYMENT_METHODS: { cash: 'Cash'; card: 'Card'; qr: 'QR' };
export function readPayment(body: any, totalCents: number, options?: { cashOptional?: boolean; shortMessage?: string }): { method: 'cash' | 'card' | 'qr'; reference: string | null; tendered: number | null; change: number | null };

import { portionLabel } from '../../../sale-portions.js';

// An On the house order, as the till and the admin panel get it (house-orders.js).
export type HouseOrder = {
  id: number; label: string; status: 'pending' | 'approved' | 'declined' | 'cancelled'; requested_at: string; requested_by: string | null; table_name: string; guests: number | null;
  items: { name: string; qty: number; note?: string | null; weight_value?: number | null; weight_unit?: 'g' | 'kg' | null; prep_station?: string | null }[]; value_cents: number;
  approvers: { id: number; name: string; decision: 'approve' | 'decline' | null }[]; closed_at: string | null; printed: boolean;
};
export const houseItems = (o: HouseOrder) => o.items.map((i) => `${i.qty}× ${portionLabel(i)}${i.note ? ` (${i.note})` : ''}`).join(' · ');
export const HOUSE_STATUS = { pending: 'Waiting for approval', approved: 'Approved', declined: 'Declined', cancelled: 'Cancelled' } as const;

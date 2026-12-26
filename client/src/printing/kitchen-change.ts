import { PREP_STATIONS, completionField, stationItems, ticketRevisionField } from '../../../preparation.js';
import { api } from '../shared/api';

// What an edit or a cancellation means for the kitchen: the slip that tells it, or null when nothing changed there or
// the food was already done. An edit that takes all the food off calls off what was on the ticket.
export function kitchenChange(before: any, after: any) {
  const gone = ['voided', 'cancelled'].includes(after.status), removed = !gone && after.kitchen_removed_json;
  const changed = PREP_STATIONS.some(s => !after[completionField(s)] && (gone ? !before[completionField(s)] : (after[ticketRevisionField(s)] ?? 0) > (before[ticketRevisionField(s)] ?? 0)));
  const slip = { ...after, items: removed ? JSON.parse(removed) : after.items, banner: gone || removed ? 'CANCELLED' : 'ORDER CHANGED' };
  return changed && PREP_STATIONS.some(s => stationItems(slip, s).length) ? slip : null;
}
export const TELL_KITCHEN = 'The kitchen screen isn’t connected. Tell the kitchen.';

// The owner's screen prints no kitchen slips: it says so when neither the kitchen's screen nor its printer is connected.
// `said` is the notice already shown, with the money to collect or give back: it stays in front.
export async function ownerTellsKitchen(before: any, after: any, said: string, notify: (s: string) => void) {
  if (!kitchenChange(before, after)) return;
  const ask = (url: string) => api(url, { redirectOnUnauthorized: false, timeoutMs: 5000 }).catch(() => ({}));
  const [screens, printer] = await Promise.all([ask('/api/admin/screens'), ask('/api/kitchen/printer?station=kitchen')]);
  if (!screens.kitchen && !printer.available) notify(`${said}. ${TELL_KITCHEN}`);
}

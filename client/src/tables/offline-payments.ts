import { useEffect, useRef } from 'react';
import { api } from '../shared/api';
import { storageKey } from '../shared/store';

// A table payment is saved on this tablet before it is sent (tablePayment.<id>), so a lost response
// never charges the table twice. One taken without a connection also keeps what the customer was told
// (tablePaymentOffline.<id>) and sends by itself when the connection is back. If the server refuses it,
// for example because another till changed the bill meanwhile, it stays here for the cashier to review:
// the cash is already in the drawer.
export type OfflineTablePayment = { tableId: number; tableName: string; totalCents: number; paymentMethod?: string; cashTenderedCents: number; paidAt: string; error?: string };

const bodyKey = (id: number) => storageKey(`tablePayment.${id}`);
const infoKey = (id: number) => storageKey(`tablePaymentOffline.${id}`);
const read = (key: string) => { try { return JSON.parse(localStorage.getItem(key) ?? 'null'); } catch { return null; } };

export const offlineTablePayment = (id: number): OfflineTablePayment | null => read(infoKey(id));
export function saveOfflineTablePayment(info: OfflineTablePayment) { localStorage.setItem(infoKey(info.tableId), JSON.stringify(info)); }
export function forgetTablePayment(id: number) { localStorage.removeItem(bodyKey(id)); localStorage.removeItem(infoKey(id)); }
// Joined tables share one bill, and any of them opens it: a payment saved under one is found from all.
export const savedPaymentTable = (ids: number[]) => ids.find((id) => read(bodyKey(id))) ?? null;
// Only the server saying no to the payment itself is a refusal. A sign-in or a staff code still missing is not.
export const refused = (e: unknown) => { const { status, needsCode } = e as { status?: number; needsCode?: boolean }; return !!status && status < 500 && status !== 401 && status !== 429 && !needsCode; };
export function offlineTablePayments(): OfflineTablePayment[] {
  const prefix = storageKey('tablePaymentOffline.'), found: OfflineTablePayment[] = [];
  try { for (let i = 0; i < localStorage.length; i++) { const key = localStorage.key(i); if (key?.startsWith(prefix)) { const info = read(key); if (info) found.push(info); } } } catch { /* storage blocked */ }
  return found.sort((a, b) => a.paidAt.localeCompare(b.paidAt));
}

// Sends one saved payment. The same body (and payment identifier) is always resent, so a payment the
// server already took returns its saved result instead of paying again.
export async function sendTablePayment(tableId: number) {
  const body = read(bodyKey(tableId));
  if (!body) { localStorage.removeItem(infoKey(tableId)); return null; }
  try {
    const result = await api<any>(`/api/tables/${tableId}/pay-bill`, { method: 'POST', body, timeoutMs: 15_000 });
    forgetTablePayment(tableId);
    return result;
  } catch (e) {
    const problem = e as Error & { status?: number }, info = offlineTablePayment(tableId);
    if (info && refused(problem)) saveOfflineTablePayment({ ...info, error: problem.message });
    throw problem;
  }
}

// While the till is connected, sends payments taken offline in the order they were taken.
// Refused ones wait for the cashier; they are not retried by themselves.
export function useOfflineTablePayments(online: boolean, onSent: (info: OfflineTablePayment, result: any) => void, onRefused: (info: OfflineTablePayment) => void) {
  const sending = useRef(false), pausedUntil = useRef(0), handlers = useRef({ onSent, onRefused });
  handlers.current = { onSent, onRefused };
  useEffect(() => {
    if (!online) return;
    const run = async () => {
      if (sending.current || Date.now() < pausedUntil.current) return;
      sending.current = true;
      try {
        for (const info of offlineTablePayments().filter(p => !p.error)) {
          try { const result = await sendTablePayment(info.tableId); if (result) handlers.current.onSent(info, result); }
          catch (e) {
            if (refused(e)) { handlers.current.onRefused({ ...info, error: (e as Error).message }); continue; }
            // It asked for a staff code and nobody typed one: don't ask again every 15 seconds in the middle of service.
            if ((e as { needsCode?: boolean }).needsCode) pausedUntil.current = Date.now() + 600_000;
            break;
          }
        }
      } finally { sending.current = false; }
    };
    void run();
    const timer = window.setInterval(() => void run(), 15_000);
    return () => window.clearInterval(timer);
  }, [online]);
}

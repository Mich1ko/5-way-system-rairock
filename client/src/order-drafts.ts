import { useCallback, useEffect, useRef, useState } from 'react';
import { storageKey } from './shared/store';
import type { TableChoice } from './tables/shared';

export type OrderDraft = {
  clientId: string; table: TableChoice | null; cart: Record<string, any>; cash: string;
  discount: any; updatedAt: string; session?: string | null; submission?: { order: any; receipt: any };
  completedOrder?: any; paymentClientId?: string;
};
type Book = { version: 1; active: string | null; entries: Record<string, OrderDraft> };
// The cashier and the waiter screen keep their own drafts, also when both are open in one browser. A waiter tablet's
// drafts from before they were apart come along (a browser that was also the cashier's leaves them there).
export function draftsKey(waiter: boolean) {
  const cashier = storageKey('drafts.cashier.v1'), own = storageKey('drafts.waiter.v1');
  if (!waiter) return cashier;
  try {
    const before = localStorage.getItem(cashier);
    if (before && !localStorage.getItem(own) && !localStorage.getItem(storageKey('session.pos'))) { localStorage.setItem(own, before); localStorage.removeItem(cashier); }
  } catch { /* storage blocked: useOrderDrafts says so */ }
  return own;
}
export const draftKeyFor = (table: TableChoice | null) => table ? `table-${table.id}` : 'takeout';
const empty = (): Book => ({ version: 1, active: null, entries: {} });
function read(key: string): { book: Book; error: string } {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return { book: empty(), error: '' };
    const book = JSON.parse(raw);
    if (book.version !== 1 || !book.entries || typeof book.entries !== 'object' || Array.isArray(book.entries)) throw new Error();
    for (const draft of Object.values(book.entries) as OrderDraft[]) {
      if (!draft || typeof draft.clientId !== 'string' || !draft.cart || typeof draft.cart !== 'object' || typeof draft.cash !== 'string') throw new Error();
    }
    return { book, error: '' };
  } catch { return { book: empty(), error: 'Saved drafts could not be read. Existing storage has been kept; do not close an unfinished order.' }; }
}

// The same screen open in two tabs shares these drafts. One tab's order never takes the place of the other's: that one
// moves aside under its own name.
function keepOthers(entries: Record<string, OrderDraft>, entryKey: string, draft: OrderDraft) {
  const old = entries[entryKey], next = { ...entries };
  if (old && old.clientId !== draft.clientId) next[`kept-${old.clientId}`] = old;
  // One order has one place here. Only a copy already sent, and still waiting for its answer, stays beside one that isn't.
  for (const [k, d] of Object.entries(next)) if (k !== entryKey && d.clientId === draft.clientId && !(d.submission && !draft.submission)) delete next[k];
  return next;
}

export function useOrderDrafts(key: string) {
  const [initial] = useState(() => read(key));
  const current = useRef(initial.book);
  const [book, setBook] = useState(initial.book), [error, setError] = useState(initial.error);
  const blocked = useRef(Boolean(initial.error));
  const update = useCallback((change: (book: Book) => Book) => {
    if (blocked.current) return false;
    const stored = read(key); // another tab may have saved since
    const next = change(stored.error ? current.current : stored.book);
    try {
      localStorage.setItem(key, JSON.stringify(next));
      current.current = next; setBook(next); setError(''); return true;
    } catch { setError('Draft not saved: device storage is unavailable or full. Keep this screen open.'); return false; }
  }, [key]);
  useEffect(() => {
    const changed = (e: StorageEvent) => { if (e.key !== key || blocked.current) return; const stored = read(key); if (!stored.error) { current.current = stored.book; setBook(stored.book); } };
    window.addEventListener('storage', changed);
    return () => window.removeEventListener('storage', changed);
  }, [key]);
  const save = useCallback((entryKey: string, draft: OrderDraft) => update(book => ({ ...book, active: entryKey, entries: { ...keepOthers(book.entries, entryKey, draft), [entryKey]: draft } })), [update]);
  // An order is done with, wherever it is kept. Another tab's order under the same name stays.
  const remove = useCallback((clientId: string) => update(book => {
    const entries = Object.fromEntries(Object.entries(book.entries).filter(([, d]) => d.clientId !== clientId));
    return { ...book, entries, active: book.active && !entries[book.active] ? Object.keys(entries).at(-1) ?? null : book.active };
  }), [update]);
  const move = useCallback((from: string, to: string, draft: OrderDraft) => update(book => {
    const entries = keepOthers(book.entries, to, draft); if (entries[from]?.clientId === draft.clientId) delete entries[from]; entries[to] = draft;
    return { ...book, active: to, entries };
  }), [update]);
  return { book, error, save, remove, move, current };
}

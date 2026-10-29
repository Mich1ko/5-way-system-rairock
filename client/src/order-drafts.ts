import { useCallback, useRef, useState } from 'react';
import type { TableChoice } from './tables/shared';

export type OrderDraft = {
  clientId: string; table: TableChoice | null; cart: Record<string, any>; cash: string;
  discount: any; updatedAt: string; session?: string | null; submission?: { order: any; receipt: any };
  completedOrder?: any; paymentClientId?: string;
};
type Book = { version: 1; active: string | null; entries: Record<string, OrderDraft> };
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

export function useOrderDrafts(key: string) {
  const [initial] = useState(() => read(key));
  const current = useRef(initial.book);
  const [book, setBook] = useState(initial.book), [error, setError] = useState(initial.error);
  const blocked = useRef(Boolean(initial.error));
  const update = useCallback((change: (book: Book) => Book) => {
    if (blocked.current) return false;
    const next = change(current.current);
    try {
      localStorage.setItem(key, JSON.stringify(next));
      current.current = next; setBook(next); setError(''); return true;
    } catch { setError('Draft not saved: device storage is unavailable or full. Keep this screen open.'); return false; }
  }, [key]);
  const save = useCallback((entryKey: string, draft: OrderDraft) => update(book => ({ ...book, active: entryKey, entries: { ...book.entries, [entryKey]: draft } })), [update]);
  const remove = useCallback((entryKey: string) => update(book => {
    const entries = { ...book.entries }; delete entries[entryKey];
    return { ...book, entries, active: book.active === entryKey ? Object.keys(entries).at(-1) ?? null : book.active };
  }), [update]);
  const move = useCallback((from: string, to: string, draft: OrderDraft) => update(book => {
    const entries = { ...book.entries }; delete entries[from]; entries[to] = draft;
    return { ...book, active: to, entries };
  }), [update]);
  return { book, error, save, remove, move, current };
}

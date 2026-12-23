import { useCallback, useEffect, useState } from 'react';
import { api } from '../shared/api';
import { time } from '../shared/format';

// ----- Waiter requests (the cashier's till) -----
// A waiter asking to move a party to another table waits here for the cashier. Each answer is signed with the
// cashier's code when codes are in use (see staff-codes.js).
type Move = { id: number; from_name: string; to_name: string; requested_by: string | null; requested_at: string };

export function useRequests(enabled: boolean) {
  const [moves, setMoves] = useState<Move[]>([]);
  const load = useCallback(async () => { if (enabled) try { setMoves((await api<{ moves: Move[] }>('/api/requests')).moves); } catch { /* offline: keep the last list */ } }, [enabled]);
  useEffect(() => {
    void load();
    window.addEventListener('pos.requests', load); window.addEventListener('online', load);
    return () => { window.removeEventListener('pos.requests', load); window.removeEventListener('online', load); };
  }, [load]);
  return { moves, count: moves.length, load };
}

export function RequestsView({ requests, notify, onChanged }: { requests: ReturnType<typeof useRequests>; notify: (m: string) => void; onChanged: () => void }) {
  const [busy, setBusy] = useState(false);
  const answer = async (m: Move, decision: 'approve' | 'reject') => {
    if (busy) return;
    setBusy(true);
    try { await api(`/api/requests/move/${m.id}/${decision}`, { method: 'POST', body: {} }); notify(decision === 'approve' ? `${m.from_name} moved to ${m.to_name}` : 'Move rejected'); onChanged(); }
    catch (e) { notify((e as Error).message); }
    finally { setBusy(false); void requests.load(); }
  };
  if (!requests.moves.length) return <div className="requests-view"><p className="empty">No waiter requests right now. Waiters’ table moves wait here for your approval.</p></div>;
  return <div className="requests-view"><h2>Table moves</h2>
    {requests.moves.map((m) => <article className="receipt-card request-card" key={m.id}>
      <div className="rc-head"><strong>{m.from_name} → {m.to_name}</strong><span className="rc-time">{time(m.requested_at)}</span><span className="pill wait">Waiting for approval</span></div>
      <div className="rc-foot"><span className="rc-meta">Asked by {m.requested_by ?? 'a waiter'}</span>
        <button className="btn small danger-outline" disabled={busy} onClick={() => void answer(m, 'reject')}>Reject</button>
        <button className="btn small primary" disabled={busy} onClick={() => void answer(m, 'approve')}>Approve</button>
      </div>
    </article>)}
  </div>;
}

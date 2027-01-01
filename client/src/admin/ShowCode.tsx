import { useEffect, useState } from 'react';
import { api } from '../shared/api';

// Owner: a person's staff code, shown when asked for and hidden again after half a minute. Every look-up is in the
// activity history.
export function ShowCode({ id, name, notify }: { id: number; name: string; notify: (m: string) => void }) {
  const [code, setCode] = useState<string | null>(null), [busy, setBusy] = useState(false);
  useEffect(() => { if (!code) return; const t = window.setTimeout(() => setCode(null), 30_000); return () => window.clearTimeout(t); }, [code]);
  async function show() {
    if (busy) return;
    setBusy(true);
    try {
      const found = (await api<{ code: string | null }>(`/api/admin/staff/${id}/staff-code/show`, { method: 'POST' })).code;
      if (found) setCode(found); else notify(`${name}’s code was set before codes could be looked up. It can be shown once ${name} uses it, or set a new one.`);
    } catch (e) { notify((e as Error).message); } finally { setBusy(false); }
  }
  return <span className="show-code">{code && <strong>{code}</strong>}<button type="button" className="btn small" disabled={busy} aria-label={`${code ? 'Hide' : 'Show'} ${name}’s staff code`} onClick={() => code ? setCode(null) : void show()}>{code ? 'Hide' : 'Show'}</button></span>;
}

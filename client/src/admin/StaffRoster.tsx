import { FormEvent, useState } from 'react';
import { api } from '../shared/api';
import { dateLabel, time } from '../shared/format';
import { Dialog } from '../shared/ui';
import { ShowCode } from './ShowCode';

const POSITIONS = [['pos', 'Cashier (POS)'], ['waiter', 'Waiter'], ['kitchen', 'Kitchen'], ['inventory', 'Inventory inspector']] as const;
const positionName = (role: string) => POSITIONS.find(([id]) => id === role)?.[1] ?? role;
const CODE_USE: Record<string, string> = {
  pos: 'ringing up, changing or voiding orders, and every bill out',
  waiter: 'every order sent and every bill request',
  inventory: 'every stock change, count and reorder level',
};

type Member = { id: number; name: string; role: string; roles?: string[]; limits?: string[]; admin_role?: string | null; has_code: number | boolean; code_open?: boolean; passkeys: number; last_used_at?: string | null };
type LastUser = { name: string; action: string; at: string } | null;
type Security = { staff?: Member[]; lastUsers?: Record<string, LastUser>; caps?: Record<string, string> } | null;
const rolesOf = (m: Member) => m.roles?.length ? m.roles : [m.role];

// One screen or several (a cashier who also waits tables), and what they may do there: everything until it's unticked.
function AccessFields({ roles, limits, caps }: { roles: string[]; limits: string[]; caps: Record<string, string> }) {
  return <>
    <fieldset className="access-boxes"><legend>Screens they can use</legend>{POSITIONS.map(([id, label]) => <label className="check" key={id}><input type="checkbox" name="roles" value={id} defaultChecked={roles.includes(id)}/> {label}</label>)}</fieldset>
    <fieldset className="access-boxes"><legend>What they can do there</legend>{Object.entries(caps).map(([id, label]) => <label className="check" key={id}><input type="checkbox" name="caps" value={id} defaultChecked={!limits.includes(id)}/> {label}</label>)}</fieldset>
  </>;
}

// Owner: the staff list. Each person has one or more screens and, optionally, a personal staff code (4–6 digits,
// unique). The code signs them in on their screens, and once anyone in a position has a code, that position's key
// actions ask for it and record who did them.
export function StaffRoster({ security, refresh, notify }: { security: Security; refresh: () => void; notify: (m: string) => void }) {
  const [editing, setEditing] = useState<Member | null>(null), [coding, setCoding] = useState<Member | null>(null), [busy, setBusy] = useState(false), [codesSet, setCodesSet] = useState(0);
  const staff = security?.staff ?? [], caps = security?.caps ?? {};
  const run = async (job: () => Promise<void>) => { if (busy) return; setBusy(true); try { await job(); refresh(); } catch (e) { notify((e as Error).message); } finally { setBusy(false); } };
  const add = (e: FormEvent<HTMLFormElement>) => { e.preventDefault(); const form = e.currentTarget, f = new FormData(form); void run(async () => {
    const d = await api<any>('/api/admin/staff', { method: 'POST', body: { name: f.get('name'), role: f.get('role'), code: String(f.get('code') ?? '') || undefined } });
    notify(`${d.name} added. Face ID / fingerprint setup code: ${d.code.slice(0, 4)} ${d.code.slice(4)} · expires ${time(d.expiresAt)}`); form.reset();
  }); };
  const save = (e: FormEvent<HTMLFormElement>) => { e.preventDefault(); if (!editing) return; const f = new FormData(e.currentTarget), roles = f.getAll('roles'), may = f.getAll('caps');
    if (!roles.length) return notify('Tick at least one screen');
    void run(async () => {
      await api(`/api/admin/staff/${editing.id}`, { method: 'PATCH', body: { name: f.get('name'), roles, limits: Object.keys(caps).filter(c => !may.includes(c)) } }); setEditing(null); notify('Staff details saved');
    }); };
  const setCode = (e: FormEvent<HTMLFormElement>) => { e.preventDefault(); if (!coding) return; const code = String(new FormData(e.currentTarget).get('code') ?? ''); void run(async () => {
    await api(`/api/admin/staff/${coding.id}/staff-code`, { method: 'POST', body: { code } }); setCoding(null); setCodesSet(n => n + 1); notify(code ? `Staff code set for ${coding.name}` : `Staff code cleared for ${coding.name}`);
  }); };
  const setupCode = (m: Member) => void run(async () => { const d = await api<any>(`/api/admin/staff/${m.id}/code`, { method: 'POST' }); notify(`Face ID / fingerprint setup code for ${d.name}: ${d.code.slice(0, 4)} ${d.code.slice(4)} · expires ${time(d.expiresAt)}`); });
  const remove = (m: Member) => { if (confirm(`Remove ${m.name}? They will be signed out everywhere and their code stops working.`)) void run(async () => { await api(`/api/admin/staff/${m.id}`, { method: 'DELETE' }); }); };
  const last = security?.lastUsers ?? {};
  return <div className="staff-roster">
    <h3>Staff</h3>
    <p className="hint">Give each cashier, waiter and inspector a personal staff code. It signs them in on their own screens in place of the shared PIN. As soon as one person in a position has a code, that tablet asks for a code for {Object.entries(CODE_USE).map(([role, use]) => `${positionName(role).toLowerCase()}: ${use}`).join('; ')}. The cashier’s Stock tab and menu changes always need one.</p>
    <div className="table-wrap"><table><thead><tr><th>Name</th><th>Screens</th><th>Staff code</th><th>Face ID / fingerprint</th><th>Actions</th></tr></thead><tbody>
      {staff.map(m => <tr key={m.id}><td>{m.name}</td><td>{rolesOf(m).map(positionName).join(', ')}{!!m.limits?.length && <small className="hint"> · {m.limits.length} thing{m.limits.length === 1 ? '' : 's'} not allowed</small>}</td><td>{m.has_code ? <><span className="pill ready">Set</span>{m.code_open && <> <ShowCode key={codesSet} id={m.id} name={m.name} notify={notify}/></>}</> : <span className="pill">None</span>}</td><td>{m.passkeys ? `${m.passkeys} device${m.passkeys === 1 ? '' : 's'}${m.last_used_at ? ` · ${dateLabel(m.last_used_at.slice(0, 10))}` : ''}` : '—'}</td>
        <td className="staff-actions"><button className="btn small" disabled={busy} onClick={() => setEditing(m)}>Edit</button><button className="btn small" disabled={busy} onClick={() => setCoding(m)}>{m.has_code ? 'Change code' : 'Set code'}</button><button className="btn small" disabled={busy} onClick={() => setupCode(m)}>Face ID setup</button><button className="btn small danger-outline" disabled={busy} onClick={() => remove(m)}>Remove</button></td></tr>)}
      {!staff.length && <tr><td colSpan={5} className="hint">No staff yet. Add them below.</td></tr>}
    </tbody></table></div>
    <form className="staff-form" onSubmit={add}><input name="name" required maxLength={40} placeholder="New staff name" aria-label="New staff name"/><select name="role" aria-label="Position">{POSITIONS.map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select><input name="code" className="masked" inputMode="numeric" pattern="\d{4,6}" maxLength={6} placeholder="Code (4–6 digits)" aria-label="Staff code for the new person" autoComplete="off"/><button className="btn primary" disabled={busy}>Add</button></form>
    <p className="hint">Tap Edit to give someone more than one screen, or to choose what they can do.</p>
    <h3>Last used with a code</h3>
    <ul className="last-users">{(['pos', 'waiter', 'inventory'] as const).map(role => { const u = last[role]; return <li key={role}><b>{positionName(role)}</b> {u ? <>{u.name} · {u.action} · {dateLabel(u.at.slice(0, 10))} {time(u.at)}</> : <span className="hint">not used yet</span>}</li>; })}</ul>
    {editing && <Dialog title={`Edit ${editing.name}`} onClose={() => setEditing(null)}><form onSubmit={save}><label>Name<input name="name" defaultValue={editing.name} required maxLength={40}/></label><AccessFields roles={rolesOf(editing)} limits={editing.limits ?? []} caps={caps}/><p className="hint">Changes take effect straight away. Their staff code stays the same and opens only the screens ticked here.</p><div className="sheet-actions"><button type="button" className="btn ghost" onClick={() => setEditing(null)}>Cancel</button><button className="btn primary" disabled={busy}>Save</button></div></form></Dialog>}
    {coding && <Dialog title={`Staff code · ${coding.name}`} onClose={() => setCoding(null)}><form onSubmit={setCode}><label>New staff code (4–6 digits)<input name="code" className="masked" inputMode="numeric" pattern="\d{4,6}" maxLength={6} autoComplete="off" autoFocus/></label><p className="hint">Codes must be different for every person. Tell {coding.name} the code in person. Only owners can look it up later, and the activity history says who did. Leave it empty and save to clear the code.</p><div className="sheet-actions"><button type="button" className="btn ghost" onClick={() => setCoding(null)}>Cancel</button><button className="btn primary" disabled={busy}>Save code</button></div></form></Dialog>}
  </div>;
}

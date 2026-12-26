import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { logout } from './api';
import { STORE_NAME, storeUrl } from './store';
import type { User } from './types';

// The app file this screen is running, to tell when the server has a newer one (none while developing).
const ownBuild = () => document.querySelector<HTMLScriptElement>('script[type="module"][src*="/assets/"]')?.src.split('/').pop() ?? null;

// Shown when backend source changed since the server started, or when this screen still runs an earlier version of the app.
// A tablet stays open for weeks: it offers the update and never reloads by itself in the middle of an order.
export function RestartNeeded() {
  const [needed, setNeeded] = useState(false), [update, setUpdate] = useState(false), later = useRef(0);
  useEffect(() => {
    let active = true, asking = false;
    const check = () => asking ? undefined : (asking = true, fetch(storeUrl('/api/version'), { cache: 'no-store', signal: AbortSignal.timeout(8000) }))
      .then(r => r.ok ? r.json() : null)
      .then(d => { if (active && d) { setNeeded(d.restartNeeded === true); setUpdate(!!d.client && !!ownBuild() && d.client !== ownBuild() && Date.now() > later.current); } }).catch(() => {}).finally(() => { asking = false; });
    void check();
    const id = window.setInterval(check, 15000);
    window.addEventListener('focus', check);
    window.addEventListener('online', check);
    return () => { active = false; clearInterval(id); window.removeEventListener('focus', check); window.removeEventListener('online', check); };
  }, []);
  if (!needed && update) return <div className="restart-banner update-ready" role="status"><span><strong>An update is ready.</strong> Reload when you’re between orders.</span><button type="button" className="update-now" onClick={() => location.reload()}>Reload</button><button type="button" aria-label="Remind me in an hour" onClick={() => { later.current = Date.now() + 3_600_000; setUpdate(false); }}>×</button></div>;
  return needed ? <div className="restart-banner" role="alert"><span><strong>Finish the update:</strong> restart the RaiRock server to load the updated features.</span><button type="button" aria-label="Hide until the next check" onClick={() => setNeeded(false)}>×</button></div> : null;
}
export function Toast({ text }: { text: string }) { return text ? <div className="toast" role="status">{text}</div> : null; }
export function Logo({ large = false, mark = false }: { large?: boolean; mark?: boolean }) { return <span className={`logo${large ? ' large' : ''}${mark ? ' mark' : ''}`} aria-label={STORE_NAME} role="img" />; }
export function Connection({ state, kitchen = false }: { state: string; kitchen?: boolean }) { return <><span className={`badge ${state === 'Live' ? 'live' : state === 'Offline' ? 'offline' : ''}`}>{kitchen || state !== 'Live' ? state === 'Offline' ? 'Offline · reconnecting…' : state : ''}</span>{kitchen && state === 'Offline' && <div className="offline-banner">Connection lost — new orders will not appear until it’s back</div>}</>; }
export function TopBar({ title, subtitle, state, user, onLogout = logout, children, showLogout = true }: { title?: string; subtitle?: string; state: string; user?: User | null; onLogout?: () => void; children?: React.ReactNode; showLogout?: boolean }) {
  return <header className="topbar photo"><div className="brand"><Logo mark /><div><div className="brand-name">{title ?? STORE_NAME}</div><div className="brand-sub">{subtitle}{user?.name ? ` · ${user.name}` : ''}</div></div></div><div className="topbar-right">{children}<Connection state={state} />{showLogout&&<button className="btn ghost small" onClick={onLogout}>{user?.name ? 'Switch' : 'Log out'}</button>}</div></header>;
}
export function Metric({ label, value, note }: { label: string; value: React.ReactNode; note?: string }) { return <div className="tile"><div className="label">{label}</div><div className="value">{value}</div>{note && <div className="delta">{note}</div>}</div>; }
export function Panel({ title, children, className = '' }: { title: React.ReactNode; children: React.ReactNode; className?: string }) { return <section className={`panel ${className}`}><h2>{title}</h2>{children}</section>; }
// A heading sits over its column the way the cells do: right-aligned over numbers (cells marked "num").
export function Table({ headers, children }: { headers: React.ReactNode[]; children: React.ReactNode }) {
  const table = useRef<HTMLTableElement>(null);
  useLayoutEffect(() => {
    const head = table.current?.tHead?.rows[0], row = table.current?.tBodies[0]?.rows[0];
    if (head && row && row.cells.length === head.cells.length) [...head.cells].forEach((th, i) => th.classList.toggle('num', row.cells[i].classList.contains('num')));
  });
  return <div className="table-wrap"><table ref={table}><thead><tr>{headers.map((h, n) => <th key={n}>{h}</th>)}</tr></thead><tbody>{children}</tbody></table></div>;
}
export function Dialog({ title, children, onClose, className }: { title:string; children:React.ReactNode; onClose:()=>void; className?:string }) { useEffect(()=>{const esc=(e:KeyboardEvent)=>{if(e.key==='Escape')onClose();};window.addEventListener('keydown',esc);return()=>window.removeEventListener('keydown',esc);},[onClose]);return <div className="dialog-backdrop" onMouseDown={e=>{if(e.target===e.currentTarget)onClose();}}><section className={className?`sheet ${className}`:'sheet'} role="dialog" aria-modal="true" aria-label={title}><h2>{title}</h2>{children}</section></div>; }
// Actions used now and then (settings, sign-out) tucked behind one button, so the screen stays uncluttered.
export function MoreMenu({ label = 'More', items }: { label?: string; items: { label: string; onClick: () => void; danger?: boolean }[] }) {
  const [open, setOpen] = useState(false), box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const outside = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const escape = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('pointerdown', outside); document.addEventListener('keydown', escape);
    return () => { document.removeEventListener('pointerdown', outside); document.removeEventListener('keydown', escape); };
  }, [open]);
  return <div className="more-menu" ref={box}><button type="button" className="btn small more-btn" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>{label} <span aria-hidden="true">▾</span></button>
    {open && <div className="more-list" role="menu">{items.map(i => <button type="button" role="menuitem" key={i.label} className={i.danger ? 'danger' : ''} onClick={() => { setOpen(false); i.onClick(); }}>{i.label}</button>)}</div>}</div>;
}

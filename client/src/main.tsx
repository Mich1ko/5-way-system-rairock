import TableBill, { hasSavedTablePayment } from './tables/TableBill';
import { preparationStation } from '../../preparation.js';
import OrderCompletion from './order-completion';
import ItemNoteEditor from './item-note-editor';
import QuantityEditor from './quantity-editor';
import { MenuEditor } from './admin/MenuEditor';
import { Kitchen as UpdatedKitchen } from './kitchen/Kitchen';
import { ReadyAlerts } from './pos/ReadyAlerts';
import { groupMenu } from './pos/menuGroups';
import { MenuGroupCard } from './pos/MenuGroupCard';
import { LivePanel } from './admin/LivePanel';
import { TableHeatmap } from './admin/TableHeatmap';
import { OwnerPassword } from './admin/OwnerPassword';
import { RecipeEditor } from './inventory/RecipeEditor';
import { ReceiptEditor } from './admin/ReceiptEditor';
import { VoidDialog } from './admin/VoidDialog';
import { Picker } from './terminal/Picker';
import { Terminal } from './terminal/Terminal';
import { RestartNeeded, Dialog } from './shared/ui';
import TabletInput, { dismissKeyboard } from './tablet-input';
import { viaTerminal } from './shared/api';
import { useReceiptPrinting, ReceiptPrinterSettings, PrintProblem, BrowserReceipt } from './printing/ReceiptPrinting';
import { MoreMenu, ConnectScreens } from './connect-screens';
import { TablesBoard } from './tables/TablesBoard';
import { TablesAdmin } from './tables/TablesAdmin';
import type { DiningTable, TableChoice } from './tables/shared';
import { tagName } from './tables/tables';
import './tables/tables.css';
import { KpiDashboard } from './kpi-dashboard';
import './admin-layout.css';
import { AppErrorBoundary } from './app-error-boundary';
import React, { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { io, Socket } from 'socket.io-client';
import { startAuthentication, startRegistration } from '@simplewebauthn/browser';
import SharedPins from './shared-pins';
import { DiningPos, DiningKitchen, DiningAdmin, DiningHistory } from './dining';
import BusinessUndo from './business-undo';
import DiscountEditor from './discount-editor';
import { totals as diningTotals } from '../../dining-domain.js';
import { withMenuDescription } from '../../menu-descriptions.js';
import './styles.css';
import './tablet.css';
import './prototype-features.css';
import './tables/readability.css';
import PortionEditor from './portion-editor';
import NumberKeypad from './number-keypad';
import { useOrderDrafts, draftKeyFor, OrderDraft } from './order-drafts';
import { RankingControl, rankItems, Ranking } from './best-sellers';
import { portionLabel, isPortionPriced, PortionDetails } from '../../sale-portions.js';
type Role = 'pos' | 'barista' | 'kitchen' | 'inventory' | 'admin';
type User = { role: Role; name?: string; staff?: { id: number; name: string; role: Role } | null };
type MenuItem = { prep_station?:string|null; pricing_mode?: 'fixed' | 'weight'; id: number; name: string; category: string; price_cents: number; available: number; sends_to_kitchen?: number; description?: string; descriptionNote?: string; descriptionSources?: { title: string; url: string }[] };
type Line = { prep_station?:string|null; discount_eligible_qty?:number|null; note?: string; id?: number; weight_value?: number | null; weight_unit?: 'g' | 'kg' | null; manual_price?: number; menu_item_id: number; name?: string; qty: number; unit_price_cents?: number; sends_to_kitchen?: number };
type CartEntry = Line & { name: string; unit_price_cents: number };
type Cart = Record<string, CartEntry>;
const cartPayload = (line: CartEntry) => ({ id: line.id, menuItemId: line.menu_item_id, qty: line.qty, note: line.note, discountEligibleQty:line.discount_eligible_qty, unitPriceCents: line.unit_price_cents, weightValue: line.weight_value, weightUnit: line.weight_unit, manualPrice: line.manual_price === 1 });
type Order = { ordered_at?:string; settlement_client_id?:string; table_name?:string; table_id?:number;guests?:number; version?: number; discount_json?: string; discount_cents?: number; visit_id?: string; id: number; client_id?: string; station: string; receipt_no: number; receipt_label?: string; created_at: string; items: Line[]; total_cents: number; subtotal_cents: number; tax_cents: number; cash_tendered_cents?: number; change_cents?: number; status: string; kitchen_status: string; edit_count: number; void_reason?: string; voided_at?: string; staff_name?: string };
type Summary = { gross_cents: number; order_count: number; void_count: number; void_cents: number; edited_count?: number; trading_days?: number };
type DayReport = { date: string; isToday: boolean; summary: Summary; topItems: { name: string; qty: number; revenue_cents: number }[]; orders: Order[]; logs: any[] };
type InventoryItem = { version: number; id: number; name: string; unit: string; quantity: number; threshold: number; low: boolean; updated_by?: string; updated_at: string };
type EventRow = { key?: string; custom_id?: number; name: string; start: string; end: string; kind: string; note?: string; hidden?: boolean; status?: string; during?: any; baseline_per_day_cents?: number; lift_pct?: number; last_year?: any };
const STORE: string = 'rairock';
const BASE = STORE === 'rairock' ? '/rairock' : '';
const STORE_NAME = 'RaiRock Seafoods';
const storeUrl = (path: string) => `${BASE}${path}`;
const screenPath = () => location.pathname.slice(BASE.length) || '/';
function storageKey(key: string) {
  const scoped = `5way.${STORE}.${key}`;
  if (STORE === 'ambiente' && localStorage.getItem(scoped) === null) {
    const old = localStorage.getItem(`5way.${key}`);
    if (old !== null) { localStorage.setItem(scoped, old); localStorage.removeItem(`5way.${key}`); }
  }
  return scoped;
}
document.documentElement.dataset.store = STORE;
const money = (cents = 0) => new Intl.NumberFormat('en-PH', { style: 'currency', currency: 'PHP' }).format(cents / 100);
const peso = (amount = 0) => new Intl.NumberFormat('en-PH', { maximumFractionDigits: 3 }).format(amount);
const time = (date?: string) => date ? new Date(date).toLocaleTimeString('en-PH', { timeZone:'Asia/Manila', hour: 'numeric', minute: '2-digit' }) : '—';
const dateLabel = (date?: string) => date ? new Date(`${date.slice(0, 10)}T12:00:00`).toLocaleDateString('en-PH', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' }) : '';
const rid = () => globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`;
const roleName: Record<Role, string> = { pos: 'POS', barista: 'Barista', kitchen: 'Kitchen display', inventory: 'Inventory', admin: 'Admin panel' };
function NavigationArrow({ direction, label, ...props }: { direction: 'previous' | 'next'; label: string } & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return <button {...props} type="button" className="btn nav-arrow" aria-label={label} title={label}>
    <svg width="24" height="24" viewBox="0 0 24 24" fill="none" aria-hidden="true" focusable="false">
      <path d={direction === 'previous' ? 'M14.5 5.5 8 12l6.5 6.5' : 'M9.5 5.5 16 12l-6.5 6.5'} stroke="currentColor" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round"/>
    </svg>
  </button>;
}
function localDay(date = new Date()) { return date.toLocaleDateString('en-CA', { timeZone: 'Asia/Manila' }); }
async function api<T = any>(url: string, options: { method?: string; body?: unknown; form?: FormData; redirectOnUnauthorized?: boolean } = {}): Promise<T> {
  const headers: HeadersInit = options.form ? {} : options.body ? { 'Content-Type': 'application/json' } : {};
  const response = await fetch(storeUrl(url), { method: options.method ?? 'GET', credentials: 'same-origin', headers, body: options.form ?? (options.body ? JSON.stringify(options.body) : undefined) });
  const payload = await response.json().catch(() => ({}));
  if (response.status === 401) {
    if (options.redirectOnUnauthorized !== false) { clearCachedSessions(); location.href = storeUrl(`/login?role=${roleFromPath()}`); }
    throw Object.assign(new Error(payload.error ?? 'Please log in'), { status: 401 });
  }
  if (!response.ok) throw Object.assign(new Error(payload.error ?? `Request failed (${response.status})`), { status: response.status });
  if (payload.undoId && STORE === 'ambiente') { window.dispatchEvent(new CustomEvent('dining.saved', { detail: payload.undoId })); window.dispatchEvent(new Event('dining.business')); }
  return payload as T;
}
function roleFromPath(): Role { const p = screenPath().slice(1); return (['pos', 'barista', 'kitchen', 'inventory', 'admin'].includes(p) ? p : 'admin') as Role; }
function clearCachedSessions() { for (const role of ['pos', 'barista', 'kitchen', 'inventory', 'admin']) localStorage.removeItem(storageKey(`session.${role}`)); }
function useSession(role: Role) {
  const [user, setUser] = useState<User | null>(null);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let active = true;
    const check = async () => {
      setReady(false);
      try {
        const response = await fetch(storeUrl(`/api/me?role=${role}`), { credentials: 'same-origin', cache: 'no-store' });
        if (response.status === 401) {
          clearCachedSessions();
          location.replace(storeUrl(`/login?role=${role}`));
          return;
        }
        if (!response.ok) throw new Error('Could not check session');
        const current = await response.json() as User;
        if (!active) return;
        setUser(current);
        localStorage.setItem(storageKey(`session.${role}`), JSON.stringify(current));
      } catch {
        if (!active) return;
        const cached = localStorage.getItem(storageKey(`session.${role}`));
        if (cached) setUser(JSON.parse(cached));
        else { location.replace(storeUrl(`/login?role=${role}`)); return; }
      }
      if (active) { document.documentElement.classList.remove('session-checking'); setReady(true); }
    };
    const onPageHide = () => document.documentElement.classList.add('session-checking');
    const onPageShow = (event: PageTransitionEvent) => { if (event.persisted) void check(); };
    window.addEventListener('pagehide', onPageHide);
    window.addEventListener('pageshow', onPageShow);
    void check();
    return () => { active = false; window.removeEventListener('pagehide', onPageHide); window.removeEventListener('pageshow', onPageShow); };
  }, [role]);
  return { user, ready };
}
function useLive(onEvent?: (event: string, data: any) => void) {
  const [state, setState] = useState<'Connecting' | 'Live' | 'Offline'>('Connecting');
  useEffect(() => {
    const socket: Socket = io({ withCredentials: true, auth: { store: STORE, screen: roleFromPath(), mirror: window.self !== window.top } });
    socket.on('connect', () => setState('Live'));
    socket.on('disconnect', () => setState('Offline'));
    socket.on('connect_error', (e) => { setState('Offline'); if (e.message === 'unauthorized') { clearCachedSessions(); location.href = storeUrl(`/login?role=${roleFromPath()}`); } });
    const events = ['order.created','order.updated','ticket.updated','menu.requested','menu.updated','inventory.updated','inventory.low','security.updated','stores.updated','dining.updated','tables.updated','screens.updated','pickup.updated'];
    events.forEach((event) => socket.on(event, (data) => { if(['dining.updated','ticket.updated','order.updated','order.created','pickup.updated'].includes(event)) window.dispatchEvent(new Event('dining.live')); if(['order.created','order.updated','ticket.updated','inventory.updated','tables.updated'].includes(event))window.dispatchEvent(new Event('rairock.live')); onEvent?.(event, data); }));
    return () => { socket.disconnect(); };
  }, [onEvent]);
  return state;
}
function useToast() {
  const [toast, setToast] = useState('');
  const notify = useCallback((value: string) => { setToast(value); window.setTimeout(() => setToast(''), 4500); }, []);
  return { toast, notify };
}
function Toast({ text }: { text: string }) { return text ? <div className="toast" role="status">{text}</div> : null; }
function Logo({ large = false, mark = false }: { large?: boolean; mark?: boolean }) { return <span className={`logo${large ? ' large' : ''}${mark ? ' mark' : ''}`} aria-label={STORE_NAME} role="img" />; }
function Connection({ state, kitchen = false }: { state: string; kitchen?: boolean }) { return <><span className={`badge ${state === 'Live' ? 'live' : state === 'Offline' ? 'offline' : ''}`}>{kitchen || state !== 'Live' ? state === 'Offline' ? 'Offline · reconnecting…' : state : ''}</span>{kitchen && state === 'Offline' && <div className="offline-banner">Connection lost — new orders will not appear until it’s back</div>}</>; }
async function logout() { await fetch(storeUrl('/api/logout'), { method: 'POST', credentials: 'same-origin' }).catch(() => {}); clearCachedSessions(); location.href = storeUrl(viaTerminal() ? '/terminal' : `/login?role=${roleFromPath()}`); }
function TopBar({ title, subtitle, state, user, onLogout = logout, children }: { title?: string; subtitle?: string; state: string; user?: User | null; onLogout?: () => void; children?: React.ReactNode }) {
  return <header className="topbar photo"><div className="brand"><Logo mark /><div><div className="brand-name">{title ?? STORE_NAME}</div><div className="brand-sub">{subtitle}{user?.name ? ` · ${user.name}` : ''}</div></div></div><div className="topbar-right">{children}<Connection state={state} /><button className="btn ghost small" onClick={onLogout}>{user?.name ? 'Switch' : 'Log out'}</button></div></header>;
}
function Metric({ label, value, note }: { label: string; value: React.ReactNode; note?: string }) { return <div className="tile"><div className="label">{label}</div><div className="value">{value}</div>{note && <div className="delta">{note}</div>}</div>; }
function Panel({ title, children, className = '' }: { title: React.ReactNode; children: React.ReactNode; className?: string }) { return <section className={`panel ${className}`}><h2>{title}</h2>{children}</section>; }
function Login({ role }: { role: Role }) {
  const [secret, setSecret] = useState(''), [error, setError] = useState(''), [setup, setSetup] = useState(false), [code, setCode] = useState(''), [pinAllowed, setPinAllowed] = useState(true), [passkeyAvailable, setPasskeyAvailable] = useState(false), [busy, setBusy] = useState(false);
  useEffect(() => { api<any>(`/api/login-options?role=${role}`).then((d) => { setPinAllowed(d.pin); setPasskeyAvailable(Boolean(window.isSecureContext && window.PublicKeyCredential && (role !== 'admin' || d.passkeys))); }).catch(() => {}); }, [role]);
  const post = <T = any,>(url: string, body: unknown) => api<T>(url, { method: 'POST', body, redirectOnUnauthorized: false });
  async function pinLogin(e: FormEvent) { e.preventDefault(); setBusy(true); setError(''); try { location.href = (await post('/api/login', { role, secret })).home; } catch (e) { setError((e as Error).message); } finally { setBusy(false); } }
  async function passkeyLogin() { setBusy(true); setError(''); try { const { options, challengeId } = await post('/api/passkeys/login/options', {}); const response = await startAuthentication({ optionsJSON: options }); location.href = (await post('/api/passkeys/login', { challengeId, response, role })).home; } catch (e) { setError((e as Error).message); } finally { setBusy(false); } }
  async function setupPasskey(e: FormEvent) { e.preventDefault(); setBusy(true); setError(''); try { const { options, challengeId } = await post('/api/passkeys/setup', { code }); const response = await startRegistration({ optionsJSON: options }); location.href = (await post('/api/passkeys/register', { challengeId, response, device: navigator.userAgent.includes('iPad') ? 'iPad' : 'Device' })).home; } catch (e) { setError((e as Error).message); } finally { setBusy(false); } }
  return <main className="login"><section className="login-card"><Logo large /><h1>{roleName[role]}</h1>
    {passkeyAvailable && !setup && <div className="passkey-area"><button className="btn primary bio-btn" onClick={passkeyLogin} disabled={busy}>◉　Sign in with Face ID / fingerprint</button><button className="link" onClick={() => setSetup(true)}>First time on this device? Set it up</button></div>}
    {setup && <form className="setup-form" onSubmit={setupPasskey}><label>Setup code from the owner<input inputMode="numeric" autoComplete="one-time-code" maxLength={9} placeholder="8 digits" value={code} onChange={e => setCode(e.target.value)} /></label><button className="btn primary" disabled={busy}>Set up Face ID / fingerprint</button><button type="button" className="link" onClick={() => setSetup(false)}>Back</button></form>}
    {passkeyAvailable && pinAllowed && <p className="or"><span>or</span></p>}
    {pinAllowed && !setup && <form className="pin-form" onSubmit={pinLogin}><label>{role === 'admin' ? 'Password' : 'PIN'}<input autoFocus type="password" inputMode={role === 'admin' ? 'text' : 'numeric'} autoComplete="current-password" required value={secret} onChange={e => setSecret(e.target.value)} /></label><button className={`btn ${passkeyAvailable ? '' : 'primary'}`} disabled={busy}>Open</button></form>}
    <p className="status error" role="alert">{error}</p>{!window.isSecureContext && <p className="hint">Face ID and fingerprint sign-in only work on the secure HTTPS address or localhost.</p>}
  </section></main>;
}
function usePosData(station: 'cashier' | 'barista') {
  const [menuData, setMenuData] = useState<{ items: MenuItem[]; pending: MenuItem[]; taxRate: number; receipt: any } | null>(null);
  const [today, setToday] = useState<any>(null),[unpaid,setUnpaid]=useState<Order[]>([]);
  const loadMenu = useCallback(async () => { const data = await api<any>(`/api/menu?station=${station}`); setMenuData(data); localStorage.setItem(storageKey(`menu.${station}`), JSON.stringify(data)); }, [station]);
  const loadToday = useCallback(async () => {setToday(await api(`/api/pos/today?station=${station}`));setUnpaid(await api(`/api/pos/unpaid?station=${station}`));}, [station]);
  const [tables,setTables]=useState<DiningTable[]>(()=>JSON.parse(localStorage.getItem(storageKey('floorTables'))??'[]'));
  const loadTables=useCallback(async()=>{const rows=await api<DiningTable[]>('/api/tables');setTables(rows);localStorage.setItem(storageKey('floorTables'),JSON.stringify(rows));},[]);
  useEffect(()=>{void loadTables().catch(()=>{});},[loadTables]);
  const onEvent = useCallback((event: string) => { if(event==='tables.updated')void loadTables().catch(()=>{}); if (event === 'menu.updated') void loadMenu(); if (event.startsWith('order.')) void loadToday(); }, [loadMenu, loadToday,loadTables]);
  const state = useLive(onEvent);
  useEffect(() => { if (state === 'Live') { void loadTables().catch(()=>{}); void loadToday().catch(()=>{}); } }, [state, loadTables, loadToday]);
  useEffect(()=>{const refresh=()=>{void loadMenu().catch(()=>{});void loadToday().catch(()=>{});};window.addEventListener('dining.business',refresh);return()=>window.removeEventListener('dining.business',refresh);},[loadMenu,loadToday]);
  useEffect(() => { void loadMenu().catch(() => { const saved = localStorage.getItem(storageKey(`menu.${station}`)); if (saved) setMenuData(JSON.parse(saved)); }); void loadToday().catch(() => {}); }, [loadMenu, loadToday, station]);
  return { menuData, today, unpaid, loadMenu, loadToday, tables,loadTables,state };
}
function MenuItemCard({ item, pending = false, availabilityMode, expanded, onAvailability, onDetails, onClose, onAdd }: {
  item: MenuItem; pending?: boolean; availabilityMode: boolean; expanded: boolean; onAvailability: () => void; onDetails: () => void; onClose: () => void; onAdd: () => void;
}) {
  const card = useRef<HTMLDivElement>(null);
  const timer = useRef<number | undefined>(undefined);
  const origin = useRef<{ x: number; y: number } | null>(null);
  const suppressClick = useRef(false);
  const cancelHold = () => { window.clearTimeout(timer.current); timer.current = undefined; origin.current = null; };
  useEffect(() => () => window.clearTimeout(timer.current), []);
  useEffect(() => {
    if (!expanded) return;
    const outside = (e: PointerEvent) => { if (!card.current?.contains(e.target as Node)) onClose(); };
    const escape = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', escape);
    return () => { document.removeEventListener('pointerdown', outside); document.removeEventListener('keydown', escape); };
  }, [expanded, onClose]);
  return <div ref={card} className="menu-card" data-expanded={expanded}><button type="button" className={`menu-item ${pending ? 'pending' : !item.available ? 'unavailable' : ''}`}
    aria-label={`${item.name}, ${pending ? 'awaiting approval' : isPortionPriced(item) ? 'By weight, enter price' : money(item.price_cents)}. ${availabilityMode && !pending ? 'Change availability; hold for description' : pending || !item.available ? 'Show description' : 'Add to order and show description; hold to read only'}`}
    aria-expanded={expanded} aria-controls={`menu-description-${item.id}`}
    onPointerDown={e => {
      if (!e.isPrimary || e.button !== 0) return;
      cancelHold(); suppressClick.current = false; origin.current = { x: e.clientX, y: e.clientY };
      timer.current = window.setTimeout(() => { suppressClick.current = true; cancelHold(); onDetails(); }, 500);
    }}
    onPointerMove={e => { if (origin.current && Math.hypot(e.clientX - origin.current.x, e.clientY - origin.current.y) > 10) { suppressClick.current = true; cancelHold(); } }}
    onPointerUp={cancelHold} onPointerCancel={() => { suppressClick.current = true; cancelHold(); }} onPointerLeave={cancelHold}
    onContextMenu={e => { e.preventDefault(); cancelHold(); suppressClick.current = true; onDetails(); }}
    onClick={e => {
      if (suppressClick.current && e.detail !== 0) { suppressClick.current = false; return; }
      if (availabilityMode && !pending) { onAvailability(); return; }
      onDetails();
      if (!pending && item.available) onAdd();
    }}>
    <span className="name">{item.name}</span>
    <span className="price">{pending ? 'Awaiting approval' : !item.available ? 'Unavailable' : availabilityMode ? 'Available' : isPortionPriced(item) ? 'By weight - Enter price' : money(item.price_cents)}</span>
  </button>
    {expanded && <div className="menu-card-description" id={`menu-description-${item.id}`} role="region" aria-label={`${item.name} description`} tabIndex={0}>
      <div className="menu-description-toolbar"><button type="button" className="menu-description-close" aria-label={`Close ${item.name} description`} onClick={() => { onClose(); card.current?.querySelector('button')?.focus({ preventScroll: true }); }}>Close <span aria-hidden="true">×</span></button></div>
      <p>{item.description}</p>
      {item.descriptionNote && <p className="menu-card-note">{item.descriptionNote}</p>}
    </div>}
  </div>;
}
function Pos({ role }: { role: 'pos' | 'barista' }) {
  const station = role === 'barista' ? 'barista' : 'cashier';
  const hiddenVoidedKey = storageKey(`hiddenVoided.${station}.${localDay()}`);
  const { user, ready } = useSession(role); const { menuData, today, unpaid, loadMenu, loadToday, tables,loadTables,state } = usePosData(station); const { toast, notify } = useToast();
  const [view, setView] = useState<'menu'|'receipts'|'today'|'tables'>(role==='pos'?'tables':'menu'), [query, setQuery] = useState(''), [receiptQuery, setReceiptQuery] = useState(''), [category, setCategory] = useState('All'), [availabilityMode, setAvailabilityMode] = useState(false);
  const [cart, setCart] = useState<Cart>({}), [cash, setCash] = useState(''), [editing, setEditing] = useState<Order|null>(null), [status, setStatus] = useState(''), [pendingOrders, setPendingOrders] = useState<any[]>(() => JSON.parse(localStorage.getItem(storageKey(`pending.${station}`)) ?? '[]'));
  const [table,setTable]=useState<TableChoice|null>(null),[step,setStep]=useState<'seats'|'order'|'complete'|'pay'>('seats'),[askTable,setAskTable]=useState<TableChoice|null>(null),[lockOpen,setLockOpen]=useState(false),[printAsk,setPrintAsk]=useState<any>(null);
  const [unpaidOpen,setUnpaidOpen]=useState(false);
  const [billTable,setBillTable]=useState<DiningTable|null>(null);
  const [noteLineKey,setNoteLineKey] = useState<string|null>(null);
  const [quantityLineKey, setQuantityLineKey] = useState<string|null>(null);
  const [nativeCashKeyboard, setNativeCashKeyboard] = useState(false);
  const cashInput = useRef<HTMLInputElement>(null);
  const [portion, setPortion] = useState<{item: MenuItem; key?: string} | null>(null);
  const [connectOpen, setConnectOpen] = useState(false);
  const [newPricingMode, setNewPricingMode] = useState<'fixed' | 'weight'>('fixed');
  const [newOpen, setNewOpen] = useState(false), [voidOrder, setVoidOrder] = useState<Order|null>(null), [printerOpen, setPrinterOpen] = useState(false);
  const [manualDiscount,setManualDiscount]=useState<any>(null),[discountOpen,setDiscountOpen]=useState(false);
  const discountHistory=useRef<any[]>([]);
  const [lastReceipt, setLastReceipt] = useState<any>(null), [saving, setSaving] = useState(false);
  const printing = useReceiptPrinting({ready,config:menuData?.receipt,notify,onReceipt:setLastReceipt});
  const autoPrint = printing.autoPrint;
  const [receiptNeedsSlip,setReceiptNeedsSlip] = useState(false);
  const [detailsItemId, setDetailsItemId] = useState<number | null>(null);
  const drafts = useOrderDrafts(storageKey(`drafts.${station}.v1`));
  const [activeDraft, setActiveDraft] = useState<string | null>(null);
  const [completedOrder,setCompletedOrder]=useState<any>(null);
  const paymentClientId=useRef<string>(rid());
  const clientId = useRef<string>(rid()), sessionAt = useRef<string | null>(null);
  const checkoutBusy = useRef(false);
  const [relocating, setRelocating] = useState(false), [needsTableReview, setNeedsTableReview] = useState(false);
  const [draftConflict, setDraftConflict] = useState<TableChoice | null | undefined>(undefined);
  const [checkoutRecovery, setCheckoutRecovery] = useState<{ key: string; draft: OrderDraft } | null>(null);
  const snapshot = (): OrderDraft => ({ clientId: clientId.current, table, cart, cash, discount: manualDiscount, session: sessionAt.current, updatedAt: new Date().toISOString(),completedOrder,paymentClientId:paymentClientId.current });
  const rememberDraft = () => !activeDraft || editing || !Object.keys(cart).length && !cash && !manualDiscount
    ? true : drafts.save(activeDraft, snapshot());
  useEffect(() => {
    if (!ready || !activeDraft || editing || saving || checkoutRecovery) return;
    if (Object.keys(cart).length || cash || manualDiscount) drafts.save(activeDraft, snapshot());
    else if (drafts.current.current.entries[activeDraft]) drafts.remove(activeDraft);
  }, [ready, activeDraft, cart, cash, manualDiscount, table, editing, saving, checkoutRecovery, completedOrder, drafts.save, drafts.remove]);
  useEffect(() => {
    const flush = () => { if (ready && !saving && !checkoutRecovery) rememberDraft(); };
    window.addEventListener('pagehide', flush);
    return () => window.removeEventListener('pagehide', flush);
  });
  const [hiddenVoidedIds, setHiddenVoidedIds] = useState<Set<number>>(() => new Set(JSON.parse(localStorage.getItem(hiddenVoidedKey) ?? '[]')));
  useEffect(() => { try { localStorage.setItem(hiddenVoidedKey, JSON.stringify([...hiddenVoidedIds])); } catch { /* Draft storage reports write failures without closing the active order. */ } }, [hiddenVoidedIds, hiddenVoidedKey]);
  useEffect(() => { if (role === 'pos' || role === 'barista') { if ('serviceWorker' in navigator && window.isSecureContext) void navigator.serviceWorker.register(storeUrl('/sw.js'), { scope: storeUrl('/') }).catch(() => {}); } }, [role]);
  const items = useMemo(() => (menuData?.items ?? []).map(item => withMenuDescription(item, STORE)), [menuData]);
  const pendingItems = useMemo(() => (menuData?.pending ?? []).map(item => withMenuDescription(item, STORE)), [menuData]);
  const taxRate = menuData?.taxRate ?? 0;
  const categories = ['All', ...Array.from(new Set(items.concat(pendingItems).map(i => i.category)))];
  const shownItems = items.filter(item => (query ? item.name.toLowerCase().includes(query.toLowerCase()) : category === 'Unavailable' ? !item.available : category === 'All' || item.category === category));
  const shownPending = pendingItems.filter(item => (query ? item.name.toLowerCase().includes(query.toLowerCase()) : category !== 'Unavailable' && (category === 'All' || item.category === category)));
  const shownCategories = categories.slice(1).filter(name => shownItems.some(item => item.category === name) || shownPending.some(item => item.category === name));
  const cartLines = Object.entries(cart).map(([key,line]) => ({...line, prep_station:line.prep_station??preparationStation(items.find(i=>i.id===line.menu_item_id)??line), key, price:line.unit_price_cents, item:items.find(i=>i.id===line.menu_item_id) ?? {id:line.menu_item_id,name:line.name,category:'',price_cents:line.unit_price_cents,available:1,pricing_mode:line.weight_value != null ? 'weight' as const : 'fixed' as const}}));
  const guided=role==='pos', showSeats=guided&&!editing&&(view==='tables'||view==='menu'&&step==='seats'),showPay=guided&&!editing&&view==='menu'&&step==='pay',showComplete=guided&&!editing&&view==='menu'&&step==='complete';
  const sessionChanged = (draft: OrderDraft, rows = tables) => {
    if (!draft.table) return false;
    const current = rows.find(t => t.id === draft.table!.id);
    return !current || (current.party?.seated_at ?? null) !== (draft.session ?? null) || Date.now() - Date.parse(draft.table.seatedAt) > 172800000;
  };
  const restoreDraft = (key: string, draft: OrderDraft) => {
    if (draft.submission) { setCheckoutRecovery({ key, draft }); return; }
    setCompletedOrder(draft.completedOrder??null);paymentClientId.current=draft.paymentClientId??rid();
    clientId.current = draft.clientId; sessionAt.current = draft.session ?? null;
    setActiveDraft(key); setTable(draft.table); setCart(draft.cart); setCash(draft.cash); setManualDiscount(draft.discount);
    if(draft.completedOrder&&draft.table){const row=tables.find(t=>t.id===draft.table!.id);if(row){setBillTable(row);setView('tables');setStep('seats');return;}}
    setNeedsTableReview(draft.completedOrder?false:sessionChanged(draft)); setEditing(null); setStep(draft.completedOrder?'complete':'order'); setView('menu'); setRelocating(false);
    cartHistory.current = []; discountHistory.current = []; setStatus('Unfinished order resumed');
  };
  const startOrder = (choice: TableChoice | null) => {
    if (!rememberDraft()) return;
    const key = draftKeyFor(choice), existing = drafts.current.current.entries[key];
    if (relocating && activeDraft && Object.keys(cart).length) {
      if (key !== activeDraft && existing) { setDraftConflict(choice); return; }
      const next = { ...snapshot(), table: choice, session: tables.find(t => t.id === choice?.id)?.party?.seated_at ?? null };
      if (!drafts.move(activeDraft, key, next)) return;
      sessionAt.current = next.session; setActiveDraft(key); setTable(choice); setNeedsTableReview(false);
    } else if (existing) { restoreDraft(key, existing); return; }
    else {
      setCompletedOrder(null);paymentClientId.current=rid();clientId.current = rid(); sessionAt.current = tables.find(t => t.id === choice?.id)?.party?.seated_at ?? null;
      setActiveDraft(key); setTable(choice); setCart({}); setCash(''); setManualDiscount(null); setNeedsTableReview(false);
      cartHistory.current = []; discountHistory.current = [];
    }
    setRelocating(false); setStep('order'); setView('menu'); setStatus('');
  };
  const discardDraft = () => {
    if (!activeDraft || !confirm('Discard this unfinished order?')) return;
    if (!drafts.remove(activeDraft)) return;
    setCompletedOrder(null);setCart({}); setCash(''); setManualDiscount(null); clientId.current = rid();
    cartHistory.current = []; discountHistory.current = []; setStatus('Draft discarded');
  };
  const pauseDraftForEdit = () => {
    if (!rememberDraft()) return false;
    setCompletedOrder(null);setActiveDraft(null); setTable(null); setCash(''); return true;
  };
  const billOut=(t:DiningTable)=>{if(rememberDraft())setBillTable(t);};
  const subtotal = cartLines.reduce((n,l)=>n+l.price*l.qty,0);
  let bill={subtotal_cents:subtotal,discount_cents:0,tax_cents:Math.round(subtotal*taxRate),total_cents:subtotal+Math.round(subtotal*taxRate)},discountError='';
  try{bill=diningTotals({discount:manualDiscount,submissions:[{lines:cartLines.map(l=>({qty:l.qty,unit_price_cents:l.price,discount_eligible_qty:l.discount_eligible_qty}))}]},taxRate);}catch(e){discountError=(e as Error).message;}
  const tax=bill.tax_cents,total=bill.total_cents,paid=Math.round((Number(cash.replace(/,/g,''))||0)*100),change=paid-total;
  const cartHistory=useRef<Cart[]>([]);
  const setQty = (key:string, delta:number) => {cartHistory.current.push({...cart});setCart(current => {const next={...current}, line=next[key];if(!line)return current;const qty=line.qty+delta;if(qty>99)return current;if(qty>0)next[key]={...line,qty,discount_eligible_qty:line.discount_eligible_qty==null?line.discount_eligible_qty:Math.min(line.discount_eligible_qty,qty)};else delete next[key];return next;});};
  const addItem = (item:MenuItem) => {
    if (!editing && !activeDraft) {
      if (drafts.current.current.entries.takeout) { restoreDraft('takeout', drafts.current.current.entries.takeout); notify('Saved takeout order resumed; tap the item again to add it.'); return; }
      startOrder(null);
    }
    if(isPortionPriced(item)){setDetailsItemId(null);setPortion({item});return;}
    const existing = Object.keys(cart).find(key=>cart[key].menu_item_id===item.id && !cart[key].manual_price && !cart[key].note);
    if(existing){setQty(existing,1);return;}
    cartHistory.current.push({...cart});
    setCart(current=>({...current,[rid()]:{menu_item_id:item.id,name:item.name,qty:1,unit_price_cents:item.price_cents,sends_to_kitchen:item.sends_to_kitchen,prep_station:preparationStation(item)}}));
  };
  const savePortion = (details:PortionDetails) => {
    if(!portion)return;
    cartHistory.current.push({...cart});
    const key=portion.key??rid(), old=portion.key?cart[portion.key]:undefined;
    setCart(current=>({...current,[key]:{...old,...details,menu_item_id:portion.item.id,name:old?.name??portion.item.name,qty:old?.qty??1,sends_to_kitchen:portion.item.sends_to_kitchen,prep_station:preparationStation(portion.item)}}));
    setPortion(null);
  };
  const addAvailable = async (item:MenuItem, available:boolean) => { try { await api(`/api/menu/${item.id}/availability`,{method:'POST',body:{available}}); void loadMenu(); notify(`${item.name} is now ${available?'available':'unavailable'}`); if(!available && !editing){cartHistory.current.push({...cart});setCart(current=>Object.fromEntries(Object.entries(current).filter(([,line])=>line.menu_item_id!==item.id)));} } catch(e) { notify((e as Error).message); } };
  const formatReceipt = (o:any) => o.receipt_label ?? (o.station === 'barista' ? `B-${String(o.receipt_no).padStart(4,'0')}` : o.receipt_no);
  const printReceipt = (o:any, reprint=false, customer=true) => { void printing.print(o,reprint,customer); };
  const offerReceipt = (o:any) => {
    setLastReceipt(o);
    if(guided){setPrintAsk(o);setView(o.status==='open'?'menu':'tables');setStep(o.status==='open'?'complete':'seats');void printing.needsSlip(o).then(setReceiptNeedsSlip);}
    else if(autoPrint) printReceipt(o);
    else printReceipt(o,false,false);
  };
  const clearFinishedDraft = (key: string) => {
    drafts.remove(key);
    if (activeDraft === key) {
      setCompletedOrder(null);setActiveDraft(null); setCart({}); setCash(''); setTable(null); setManualDiscount(null);
      cartHistory.current = []; discountHistory.current = []; clientId.current = rid();
    }
    setCheckoutRecovery(null); setNeedsTableReview(false);
  };
  const retainCompleted = (key:string,draft:OrderDraft,order:any) => {
    if(guided&&draft.table){
      clearFinishedDraft(key);setView('tables');setStep('seats');
      setStatus(order.offline?'Order saved offline. Give the printed tickets to the preparation stations.':'Order sent to the preparation stations and added to '+draft.table.name+' bill.');
      void printing.print(order,false,false);return;
    }
    const cartCopy=order.id ? Object.fromEntries(order.items.map((i:any)=>[String(i.id),{...i,name:i.name??'',unit_price_cents:i.unit_price_cents??0}])) : draft.cart;
    const retained={...draft,cart:cartCopy,completedOrder:order,paymentClientId:paymentClientId.current,session:order.seated_at??draft.table?.seatedAt??null};delete retained.submission;
    const nextKey='completed-'+draft.clientId;
    if(!drafts.move(key,nextKey,retained)){setCheckoutRecovery({key,draft});setStatus('Order saved on the server; local draft storage needs attention.');return;}
    setCart(cartCopy);setCompletedOrder(order);setActiveDraft(nextKey);sessionAt.current=retained.session;
    setCheckoutRecovery(null);setNeedsTableReview(false);setStep('complete');setView('menu');
    setStatus(order.offline?'Order saved offline - tell the kitchen directly.':'Order completed and sent to the preparation stations.');
    offerReceipt(order);
  };
  const openUnpaid = (order:any) => {
    if(!rememberDraft())return;
    if(order.table_id){const row=tables.find(t=>t.id===order.table_id);if(row){setBillTable(row);setView('tables');setStep('seats');return;}}
    const key='completed-'+order.client_id,existing=drafts.current.current.entries[key];
    if(existing){restoreDraft(key,{...existing,completedOrder:order});return;}
    const choice=order.table_id?{id:order.table_id,name:order.table_name,guests:order.guests??1,tag:order.customer_tag??null,seatedAt:order.seated_at}:null;
    const draft={clientId:order.client_id,table:choice,cart:Object.fromEntries(order.items.map((i:any)=>[String(i.id),i])),cash:'',discount:JSON.parse(order.discount_json??'null'),updatedAt:new Date().toISOString(),completedOrder:order,paymentClientId:rid(),session:order.seated_at};
    if(drafts.save(key,draft))restoreDraft(key,draft);
  };
  async function completeOrder(){
    if(!cartLines.length||saving||checkoutBusy.current||discountError||completedOrder)return;
    checkoutBusy.current=true;setSaving(true);
    try {
      if(table){try{const latest=await api<DiningTable[]>('/api/tables');if(sessionChanged(snapshot(),latest)){setNeedsTableReview(true);return;}}catch(e){if((e as any).status)return notify((e as Error).message);}}
      const key=activeDraft??draftKeyFor(table),createdAt=new Date().toISOString();
      const order={clientId:clientId.current,station,createdAt,deferredPayment:true,discount:manualDiscount,items:cartLines.map(cartPayload),...(table?{table:{tableId:table.id,guests:table.guests,customerTag:table.tag,seatedAt:table.seatedAt}}:{})};
      const receipt={status:'open',unpaid:true,client_id:clientId.current,station,created_at:createdAt,table_name:table?.name,guests:table?.guests,subtotal_cents:subtotal,discount_cents:bill.discount_cents,discount_json:JSON.stringify(manualDiscount),tax_cents:tax,total_cents:total,items:cartLines};
      const draft={...snapshot(),submission:{order,receipt}};
      if(!drafts.save(key,draft))return;
      await finishSubmission(key,draft);
    } finally {checkoutBusy.current=false;setSaving(false);}
  }
  async function finishSubmission(key: string, savedDraft: OrderDraft) {
    const submission = savedDraft.submission!;
    checkoutBusy.current = true;
    setSaving(true); setStatus('Sending...');
    try {
      const saved = await api<Order>(submission.order.action==='settle'?'/api/pos/pay-completed':'/api/orders', { method: 'POST', body: submission.order });
      if(submission.order.deferredPayment && saved.status==='open'){retainCompleted(key,savedDraft,saved);void loadToday();void loadTables();return;}
      clearFinishedDraft(key); setStatus('Receipt #' + formatReceipt(saved) + ' saved');
      offerReceipt(saved); void loadToday(); void loadTables();
    } catch (e) {
      const err = e as Error & { status?: number };
      if (!err.status || err.status >= 500) {
        try {
          const stored = JSON.parse(localStorage.getItem(storageKey('pending.' + station)) ?? '[]');
          const next = stored.some((o: any) => o.clientId === submission.order.clientId) ? stored : [...stored, { ...submission.order, draft: submission.receipt }];
          localStorage.setItem(storageKey('pending.' + station), JSON.stringify(next)); setPendingOrders(next);
          if(submission.order.deferredPayment){retainCompleted(key,savedDraft,{...submission.receipt,offline:true});return;}
          clearFinishedDraft(key); setStatus('No connection - sale saved. Tell the preparation stations directly.');
          offerReceipt({ ...submission.receipt, offline: true });
        } catch {
          setActiveDraft(null); setCart({}); setCash(''); setTable(null); setManualDiscount(null);
          setCheckoutRecovery({ key, draft: savedDraft });
          setStatus('Checkout could not be confirmed or queued. Keep this screen open and retry.');
        }
      } else {
        const editable = { ...savedDraft }; delete editable.submission;
        drafts.save(key, editable); setCheckoutRecovery(null); restoreDraft(key, editable);
        setStatus('Not sent: ' + err.message);
      }
    } finally { checkoutBusy.current = false; setSaving(false); }
  }
  async function completeSale() {
    if (!cartLines.length || paid < total || saving || checkoutBusy.current || discountError || needsTableReview) return;
    checkoutBusy.current = true; setSaving(true);
    if (table && !completedOrder) {
      let latest = tables;
      try { latest = await api<DiningTable[]>('/api/tables'); }
      catch (e) { if ((e as any).status) { setStatus((e as Error).message); checkoutBusy.current = false; setSaving(false); return; } }
      if (sessionChanged(snapshot(), latest)) { setNeedsTableReview(true); setStep('order'); checkoutBusy.current = false; setSaving(false); return; }
    }
    const key = activeDraft ?? draftKeyFor(table), createdAt = new Date().toISOString();
    const order = completedOrder ? {action:'settle',createdAt,clientId:paymentClientId.current,orderClientId:completedOrder.client_id,cashTenderedCents:paid,expectedTotalCents:total,discount:manualDiscount,allocations:cartLines.map((l,index)=>({id:l.id,index,qty:l.discount_eligible_qty??l.qty}))} : { clientId: clientId.current, station, createdAt, cashTenderedCents: paid, discount: manualDiscount, items: cartLines.map(cartPayload), ...(table ? { table: { tableId: table.id, guests: table.guests, customerTag: table.tag, seatedAt: table.seatedAt } } : {}) };
    const receipt = { ordered_at:completedOrder?.ordered_at??completedOrder?.created_at,status:'paid', receipt_no: null, station, created_at: createdAt, table_name: table?.name, guests: table?.guests, subtotal_cents: subtotal, discount_cents: bill.discount_cents, discount_json: JSON.stringify(manualDiscount), tax_cents: tax, total_cents: total, cash_tendered_cents: paid, change_cents: change, staff_name: user?.name, items: cartLines.map(l => ({ name: l.name, qty: l.qty, unit_price_cents: l.price, weight_value: l.weight_value, weight_unit: l.weight_unit, manual_price: l.manual_price, note:l.note,discount_eligible_qty:l.discount_eligible_qty, prep_station:l.prep_station, sends_to_kitchen: l.sends_to_kitchen })) };
    const savedDraft = { ...snapshot(), submission: { order, receipt } };
    if (!drafts.save(key, savedDraft)) { setStatus('Checkout paused because this device could not save the order.'); checkoutBusy.current = false; setSaving(false); return; }
    await finishSubmission(key, savedDraft);
  }
  const syncPending = useCallback(async()=>{ const saved:any[]=JSON.parse(localStorage.getItem(storageKey(`pending.${station}`))??'[]'); for(const order of saved.filter(p=>!p.error)) { try { const result=await api(order.action==='settle'?'/api/pos/pay-completed':'/api/orders',{method:'POST',body:order}); if(order.deferredPayment){for(const [key,draft] of Object.entries(drafts.current.current.entries))if(draft.clientId===order.clientId&&draft.completedOrder){drafts.save(key,{...draft,completedOrder:result});if(completedOrder?.client_id===order.clientId)setCompletedOrder(result);}} const remain=JSON.parse(localStorage.getItem(storageKey(`pending.${station}`))??'[]').filter((p:any)=>p.clientId!==order.clientId); localStorage.setItem(storageKey(`pending.${station}`),JSON.stringify(remain));setPendingOrders(remain); void loadToday(); } catch(error) { const err=error as Error & {status?:number};if(err.status&&err.status<500){const updated=JSON.parse(localStorage.getItem(storageKey(`pending.${station}`))??'[]').map((p:any)=>p.clientId===order.clientId?{...p,error:err.message}:p);localStorage.setItem(storageKey(`pending.${station}`),JSON.stringify(updated));setPendingOrders(updated);continue;}break; } } },[station,loadToday,completedOrder]);
  useEffect(()=>{ if(state==='Live') void syncPending(); const id=window.setInterval(()=>void syncPending(),20000);window.addEventListener('online',syncPending);return()=>{clearInterval(id);window.removeEventListener('online',syncPending);}; },[state,syncPending]);
  async function saveEdit() { if(!editing || !cartLines.length || discountError)return; try { const r=await api<any>(`/api/orders/${editing.id}`,{method:'PATCH',body:{expectedVersion:editing.version,discount:manualDiscount,items:cartLines.map(cartPayload)}});setStatus(r.differenceCents>0?`Updated · Collect ${money(r.differenceCents)}`:r.differenceCents<0?`Updated · Give back ${money(-r.differenceCents)}`:'Receipt updated · Total unchanged');setLastReceipt((current:any)=>current?.id===r.order.id?{...r.order,reprint:current.reprint}:current);setEditing(null);setStep('order');setView('menu');setCart({});setManualDiscount(null);cartHistory.current=[];discountHistory.current=[];void loadToday(); }catch(e){notify((e as Error).message);} }
  async function submitVoid(e:FormEvent<HTMLFormElement>) { e.preventDefault(); if(!voidOrder)return; const reason=String(new FormData(e.currentTarget).get('reason')??'').trim();if(!reason)return;try{await api(`/api/orders/${voidOrder.id}/void`,{method:'POST',body:{reason}});notify(`Receipt #${formatReceipt(voidOrder)} voided · Return ${money(voidOrder.total_cents)}`);setLastReceipt((current:any)=>current?.id===voidOrder.id?null:current);setVoidOrder(null);void loadToday();}catch(e){notify((e as Error).message);} }
  async function submitMenu(e:FormEvent<HTMLFormElement>) { e.preventDefault(); const f=new FormData(e.currentTarget), name=String(f.get('name')??'').trim(),cat=String(f.get('category')??'').trim(),priceCents=newPricingMode==='weight'?0:Math.round(Number(f.get('price'))*100);if(!name||!cat||(newPricingMode==='fixed'&&priceCents<=0))return notify('Enter a name, category, and valid price');setSaving(true);try{await api('/api/menu/requests',{method:'POST',body:{name,category:cat,priceCents,pricingMode:newPricingMode,sendsToKitchen:f.has('kitchen')}});setNewOpen(false);void loadMenu();notify('Menu item sent for approval');}catch(e){notify((e as Error).message);}finally{setSaving(false);} }
  const filterReceipts=(today?.orders??[]).filter((o:Order)=>(o.status!=='voided'||!hiddenVoidedIds.has(o.id))&&(!receiptQuery||String(formatReceipt(o)).toLowerCase().includes(receiptQuery.toLowerCase())||o.items.some(i=>(i.name??'').toLowerCase().includes(receiptQuery.toLowerCase()))));
  const payArea = <div className="pay-area"><div className="tender"><div className="cash-label"><label htmlFor="cash-received">Cash received</label><button type="button" className="link native-keyboard" aria-pressed={nativeCashKeyboard} onClick={()=>{const next=!nativeCashKeyboard;setNativeCashKeyboard(next);dismissKeyboard();if(next&&cashInput.current){cashInput.current.inputMode='decimal';cashInput.current.focus();}}}>{nativeCashKeyboard?'App keypad':'Tablet keypad'}</button></div><button className="link" onClick={()=>setCash('')}>Reset</button><input id="cash-received" ref={cashInput} aria-label="Cash received" inputMode={nativeCashKeyboard?'decimal':'none'} enterKeyHint="done" autoComplete="off" placeholder="0.00" value={cash} onChange={e=>{if(/^\d*(\.\d{0,2})?$/.test(e.target.value))setCash(e.target.value);}}/></div><NumberKeypad label="Cash keypad" value={cash} onChange={setCash} disabled={saving}/><div className="quick-cash">{[1000,500,200,100,50,20,10,5,1].map(d=><button className="cash-btn" key={d} onClick={()=>setCash(String((Number(cash)||0)+d))}>₱{d.toLocaleString('en-PH')}</button>)}<button className="cash-btn exact" onClick={()=>setCash((total/100).toFixed(2))}>Exact</button></div><div className="change-row"><span>{paid&&change<0?'Still needed':'Change'}</span><strong className={change<0?'short':''}>{paid?money(Math.abs(change)):'—'}</strong></div><button className="btn primary big" disabled={!cartLines.length||paid<total||saving||!!discountError||needsTableReview} onClick={()=>void completeSale()}>Complete sale</button></div>;
  if(!ready)return <div className="loading">Opening till…</div>;
  return <div className="pos-shell" data-view={showSeats?'seats':showPay||showComplete?'pay':view}>
    <ReadyAlerts station={station}/><section className="pos-main" inert={saving}><header className="pos-head"><Logo mark />{station==='barista'&&<span className="station-name">Barista</span>}<nav className="views">{role==='pos'&&<button className={`view-tab ${view==='tables'?'active':''}`} onClick={()=>setView('tables')}>Tables</button>}{(['menu','receipts','today'] as const).map(v=><button className={`view-tab ${view===v?'active':''}`} onClick={()=>{setView(v);if(v!=='menu')void loadToday();}} key={v}>{v==='today'?'Today':v[0].toUpperCase()+v.slice(1)}</button>)}</nav><div className="head-right">{view==='menu'&&lastReceipt&&lastReceipt.status!=='voided'&&<button className="btn small" onClick={()=>printReceipt(lastReceipt,true)}>{lastReceipt.status==='open'?'Print order copy #':'Print receipt #'}{formatReceipt(lastReceipt)}</button>}<Connection state={state}/><span className="who">{user?.name}</span><MoreMenu items={[{label:'General terminal',onClick:()=>{location.href=storeUrl('/terminal');}},{label:'Connect devices',onClick:()=>setConnectOpen(true)},{label:'+ New item',onClick:()=>setNewOpen(true)},{label:'Printer',onClick:()=>setPrinterOpen(true)},{label:user?.name?'Switch':'Log out',onClick:()=>void logout(),danger:true}]}/></div></header>
      {drafts.error && <div className="draft-banner draft-error" role="alert">{drafts.error}</div>}
      {!editing && !showPay && !drafts.error && activeDraft && drafts.book.entries[activeDraft] && <div className="draft-banner"><p>Saved on this device</p><button type="button" className="btn small" disabled={!!completedOrder} onClick={discardDraft}>Discard draft</button></div>}
      {!editing && Object.keys(drafts.book.entries).length > 0 && (!activeDraft || showSeats) && <div className="draft-banner"><strong>Resume unfinished order</strong><div className="draft-actions">{Object.entries(drafts.book.entries).sort(([a], [b]) => a === drafts.book.active ? -1 : b === drafts.book.active ? 1 : a.localeCompare(b)).map(([key, draft]) => <button key={key} className="btn small" onClick={() => { if (rememberDraft()) restoreDraft(key, draft); }}>{draft.table?.name ?? 'Takeout'} - {Object.values(draft.cart).reduce((n: number, l: any) => n + l.qty, 0)} items</button>)}</div></div>}
      {needsTableReview && <div className="draft-banner draft-error" role="alert">This table's seating has changed. Select the destination again before payment.<button className="btn small" onClick={() => { setRelocating(true); setStep('seats'); setView('tables'); }}>Select destination table</button></div>}
      {guided&&!editing&&(view==='tables'||view==='menu')&&<nav className="flow-steps" aria-label="Order steps">{([[1,'Table'],[2,'Order'],[3,table?'Send':'Pay & print']] as const).map(([n,label])=><button key={n} className={(showSeats?1:showPay||showComplete?3:2)===n?'current':''} aria-current={(showSeats?1:showPay||showComplete?3:2)===n?'step':undefined} disabled={n===3&&!cartLines.length||n===2&&!!completedOrder} onClick={()=>{if(n===3&&!table&&!completedOrder){setLockOpen(true);return;}setStep(n===1?'seats':n===2?'order':table&&!completedOrder?'complete':'pay');setView(n===1?'tables':'menu');}}><span className="step-num">{n}</span>{label}</button>)}</nav>}
      {showSeats&&<div className="view seats-view"><div className="seats-head"><div><h1>Where are the customers sitting?</h1><p className="hint">{tables.filter(t=>t.party).length} of {tables.length} tables occupied. Tap a table to start or bill out.</p></div><div className="seats-actions">{unpaid.length>0&&<button className="btn big" onClick={()=>setUnpaidOpen(true)}>Unpaid orders ({unpaid.length})</button>}<button className="btn big" onClick={()=>startOrder(null)}>Takeout · no table</button></div></div>{status&&<p className="status" role="status">{status}</p>}{pendingOrders.length>0&&<p className="status warn">{pendingOrders.length} sale(s) saved on this device — {pendingOrders.some(o=>o.error)?'needs owner review':'sending automatically when online'}.</p>}<div className="saved-table-payments">{tables.filter(t=>hasSavedTablePayment(t.id)).map(t=><button type="button" className="btn" key={t.id} onClick={()=>billOut(t)}>Check saved payment for {t.name}</button>)}</div><TablesBoard tables={tables} chosenId={table?.id} quickSeat draftIds={Object.values(drafts.book.entries).flatMap(d=>d.table?[d.table.id]:[])} onChoose={setAskTable} onBillOut={billOut} onPay={id=>{const order=unpaid.find(o=>o.id===id);if(order)openUnpaid(order);}}/>{!tables.length&&<p className="hint">Add your tables in Admin → Tables & menu.</p>}</div>}
      {showComplete&&<OrderCompletion tableName={table?.name??'Takeout'} lines={cartLines} total={total} completed={completedOrder} saving={saving} error={discountError} onEdit={()=>setStep('order')} onComplete={()=>void completeOrder()} onPrint={()=>printReceipt({...completedOrder,unpaid:true},true)} onPay={()=>setStep('pay')} onTables={()=>{if(rememberDraft()){setView('tables');setStep('seats');}}}/>}
      {showPay&&<div className="view pay-view"><section className="pay-summary">{!drafts.error && activeDraft && drafts.book.entries[activeDraft] && <p className="hint draft-saved">Saved on this device</p>}<h1>Payment · {table?.name??'Takeout'}</h1><ul className="summary-lines">{cartLines.map(l=><li key={l.key}><span>{l.qty} × {portionLabel(l)}{l.note&&<small className="item-preparation-note">Note: {l.note}</small>}{manualDiscount?.kind==='shared'&&l.discount_eligible_qty===0&&<small className="item-preparation-note">Full price - excluded from shared discount</small>}</span><strong>{money(l.price*l.qty)}</strong></li>)}</ul><dl className="totals">{manualDiscount&&<><dt>Subtotal</dt><dd>{money(subtotal)}</dd><dt>Discount {manualDiscount.label}</dt><dd>−{money(bill.discount_cents)}</dd></>}{!!taxRate&&<><dt>Tax</dt><dd>{money(tax)}</dd></>}</dl>{manualDiscount&&<p>{manualDiscount.reason}</p>}<div className="pay-total"><span>Total</span><strong>{money(total)}</strong></div><div className="sheet-actions"><button className="btn" onClick={()=>setStep(completedOrder?'complete':'order')}>Back to order</button><button className="btn" onClick={()=>setDiscountOpen(true)}>Discount</button></div></section><section className="panel pay-panel">{payArea}<p className="status" role="status">{status}</p></section></div>}
      {view==='menu'&&!showSeats&&!showPay&&!showComplete&&<div className="view menu-layout">
        <aside className="menu-sidebar"><h2>Categories</h2><nav className="categories" aria-label="Menu categories">{[...categories,...(items.some(i=>!i.available)?['Unavailable']:[])].map(c=><button key={c} className={`chip ${category===c?'active':''}`} aria-pressed={category===c} onClick={()=>{setCategory(c);setQuery('');}}>{c}</button>)}</nav></aside>
        <div className="menu-content">{guided&&!editing&&<div className="order-for"><strong>{table?.name??'Takeout'}</strong>{table&&<><span className="qty guests"><button aria-label="One fewer guest" onClick={()=>setTable({...table,guests:Math.max(1,table.guests-1)})}>−</button><span>{table.guests} guests</span><button aria-label="One more guest" onClick={()=>setTable({...table,guests:Math.min(50,table.guests+1)})}>+</button></span>{(['vip','repeat'] as const).map(tag=><button key={tag} className={`chip ${table.tag===tag?'active':''}`} onClick={()=>setTable({...table,tag:table.tag===tag?null:tag})}>{tagName(tag)}</button>)}</>}<button className="btn small" onClick={()=>{if(!rememberDraft())return;setRelocating(true);setStep('seats');setView('tables');}}>Change table</button></div>}
        <div className="tools"><div className="menu-search"><input className="search" type="search" enterKeyHint="done" aria-label="Search the menu" placeholder="Search the menu" value={query} onChange={e=>setQuery(e.target.value)}/>{query&&<button type="button" className="btn small" aria-label="Clear menu search" onClick={()=>{setQuery('');dismissKeyboard();}}>Clear</button>}</div><button className={`btn small ${availabilityMode?'primary':''}`} onClick={()=>setAvailabilityMode(!availabilityMode)}>{availabilityMode?'Done':'Availability'}</button></div>
        <p className={`avail-hint ${availabilityMode?'availability-instructions':''}`}>{availabilityMode ? 'Tap an item to change availability. Hold an item to view its description.' : 'Tap an item or serving size to add it. Weight / price opens the portion editor. Tap i for details.'}</p>
        <div className="menu-grid">
          {shownCategories.map(name=><React.Fragment key={name}>
            <div className="menu-category-heading"><h2>{name}</h2>{name==='Whiskey'&&<span>30 ml per shot (approximately 1 oz)</span>}</div>
            {groupMenu(shownItems.filter(item=>item.category===name)).map(group=><MenuGroupCard key={group.key} group={group} qtyOf={id=>Object.values(cart).filter(l=>l.menu_item_id===id).reduce((n,l)=>n+l.qty,0)} availabilityMode={availabilityMode} expanded={group.items.some(({item})=>detailsItemId===item.id)} onAvailability={item=>void addAvailable(item,!item.available)} onDetails={()=>setDetailsItemId(group.items[0].item.id)} onClose={()=>setDetailsItemId(null)} onAdd={addItem}/>)}
            {shownPending.filter(item=>item.category===name).map(item=><MenuItemCard key={`pending-${item.id}`} item={item} pending availabilityMode={availabilityMode} expanded={detailsItemId===item.id} onAvailability={()=>{}} onDetails={()=>setDetailsItemId(item.id)} onClose={()=>setDetailsItemId(null)} onAdd={()=>{}}/>)}
          </React.Fragment>)}
          {!shownCategories.length&&<p className="empty grid-empty">No items match your search.</p>}
        </div>
        </div>
      </div>}
      {view==='receipts'&&<div className="view"><div className="tools"><input className="search" type="search" placeholder="Find a receipt number or item" value={receiptQuery} onChange={e=>setReceiptQuery(e.target.value)}/></div><div className="receipt-list">{filterReceipts.map((o:Order)=><article className={`receipt-card ${o.status==='voided'?'voided':''}`} key={o.id}><div className="rc-head"><strong>#{formatReceipt(o)}</strong><span className="rc-time">{time(o.created_at)}</span>{o.status==='voided'&&<span className="pill void">Voided</span>}{o.edit_count>0&&<span className="pill">Edited ×{o.edit_count}</span>}<span className="rc-total">{money(o.total_cents)}</span>{o.status==='voided'&&<button className="rc-dismiss" type="button" title="Hide this voided receipt" aria-label={`Hide voided receipt #${formatReceipt(o)}`} onClick={()=>setHiddenVoidedIds(current=>new Set(current).add(o.id))}>×</button>}</div><div>{o.items.map(i=>`${i.qty}× ${portionLabel(i)}`).join(' · ')}</div><div className="rc-foot"><span className="rc-meta">{o.status==='voided'?`Voided ${time(o.voided_at)} · ${o.void_reason}`:`Cash ${money(o.cash_tendered_cents)} · change ${money(o.change_cents)}`}</span><button className="btn small" onClick={()=>printReceipt(o,true)}>Print</button>{o.status!=='voided'&&<><button className="btn small" onClick={()=>{if(!pauseDraftForEdit())return;setEditing(o);setManualDiscount(JSON.parse(o.discount_json??'null'));cartHistory.current=[];discountHistory.current=[];setCart(Object.fromEntries(o.items.map(i=>[String(i.id??rid()),{...i,name:i.name??'',unit_price_cents:i.unit_price_cents??0}])));setView('menu');}}>Edit</button><button className="btn small danger-outline" onClick={()=>setVoidOrder(o)}>Void</button></>}</div></article>)}{!filterReceipts.length&&<p className="empty">{today?.orders?.length?'No receipts to show':'No receipts yet today'}</p>}</div></div>}
      {view==='today'&&<div className="today"><div className="tiles">{today&&<><Metric label="Sales today" value={money(today.summary.gross_cents)}/><Metric label="Receipts" value={today.summary.order_count}/><Metric label="Average sale" value={today.summary.order_count?money(Math.round(today.summary.gross_cents/today.summary.order_count)):'—'}/><Metric label="Voided" value={`${today.summary.void_count} · ${money(today.summary.void_cents)}`}/></>}</div><Panel title="Sold today"><Table headers={['Item','Qty','Sales']}>{(today?.topItems??[]).map((i:any)=><tr key={i.name}><td>{i.name}</td><td className="num">{i.qty}</td><td className="num">{money(i.revenue_cents)}</td></tr>)}</Table></Panel></div>}
    </section>
    {view==='menu'&&!showSeats&&!showPay&&<aside className="pos-cart" inert={saving}><div className="cart-head"><button className="link" disabled={!cartHistory.current.length} onClick={()=>{const previous=cartHistory.current.pop();if(previous)setCart(previous);}}>Undo</button><h2>{editing?`Editing #${formatReceipt(editing)}`:'Order'}</h2>{!editing&&<button className="link" onClick={()=>{cartHistory.current.push({...cart});setCart({});setCash('');}}>Clear</button>}</div>{editing&&<p className="edit-banner">Was {money(editing.total_cents)} · paid {time(editing.created_at)}</p>}<ul className="cart-lines">{cartLines.map(l=><li className="cart-line" key={l.key}><span className="line-name">{portionLabel(l)}{l.manual_price===1&&<small className="portion-note">Manual price per portion</small>}{l.note&&<small className="item-preparation-note">Note: {l.note}</small>}{manualDiscount?.kind==='shared'&&l.discount_eligible_qty===0&&<small className="item-preparation-note">Full price - excluded from shared discount</small>}</span><span className="line-total">{money(l.price*l.qty)}</span><span className="qty"><button onClick={()=>setQty(l.key,-1)}>−</button><button type="button" className="qty-value" aria-label={`Set quantity for ${portionLabel(l)}`} onClick={()=>setQuantityLineKey(l.key)}><span>{l.qty}</span></button><button disabled={l.qty>=99} onClick={()=>setQty(l.key,1)}>+</button></span><button type="button" className="link item-note-edit" aria-label={`${l.note?'Edit':'Add'} note for ${portionLabel(l)}`} onClick={()=>setNoteLineKey(l.key)}>{l.note?'Edit note':'Add note'}</button>{isPortionPriced(l.item)&&<button className="link portion-edit" onClick={()=>setPortion({item:l.item,key:l.key})}>Weight / price</button>}</li>)}{!cartLines.length&&<li className="cart-empty"><Logo mark/>No items yet</li>}</ul><div className="cart-foot"><dl className="totals"><dt hidden={!taxRate&&!manualDiscount}>Subtotal</dt><dd hidden={!taxRate&&!manualDiscount}>{money(subtotal)}</dd><dt hidden={!taxRate}>Tax</dt><dd hidden={!taxRate}>{money(tax)}</dd>{manualDiscount&&<><dt>Discount {manualDiscount.label}</dt><dd>−{money(bill.discount_cents)}</dd></>}<dt className="grand">Total</dt><dd className="grand">{money(total)}</dd></dl><div className="dining-actions"><button className="btn small" onClick={()=>setDiscountOpen(true)}>Discount</button><button className="btn small" disabled={!discountHistory.current.length} onClick={()=>setManualDiscount(discountHistory.current.pop()??null)}>Undo discount</button>{manualDiscount&&<small>{manualDiscount.reason}</small>}{discountError&&<p className="dining-error">{discountError}</p>}</div>{!editing?(guided?<button className="btn primary big" disabled={!cartLines.length||!!discountError} onClick={()=>{if(table){setStep('complete');setView('menu');}else setLockOpen(true);}}>{table?'Next: Send order':'Next: Pay & print'}</button>:payArea):<div className="pay-area"><div className="change-row"><span>Difference</span><strong>{money(Math.abs(total-editing.total_cents))}</strong></div><div className="edit-buttons"><button className="btn" onClick={()=>{setEditing(null);setCart({});setManualDiscount(null);cartHistory.current=[];discountHistory.current=[];}}>Cancel</button><button className="btn primary" onClick={()=>void saveEdit()} disabled={!cartLines.length||!!discountError}>Save changes</button></div></div>}<p className="status" role="status">{status}</p>{pendingOrders.length>0&&<p className="status warn">{pendingOrders.filter(o=>!o.error).length>0?`${pendingOrders.filter(o=>!o.error).length} sale(s) saved on this device — sending automatically when online.`:`${pendingOrders.length} sale(s) were rejected by the server (${pendingOrders[0]?.error}). Tell the owner.`}</p>}</div></aside>}
    {draftConflict !== undefined && <Dialog title="Table already has an unfinished order" onClose={() => setDraftConflict(undefined)}><p>Your current order remains saved. Resume the destination's order or cancel the move.</p><div className="sheet-actions"><button className="btn" onClick={() => setDraftConflict(undefined)}>Cancel</button><button className="btn primary" onClick={() => { const key = draftKeyFor(draftConflict); const draft = drafts.current.current.entries[key]; setDraftConflict(undefined); if (draft) restoreDraft(key, draft); }}>Resume existing</button></div></Dialog>}
    {checkoutRecovery && <Dialog title="Checkout awaiting confirmation" onClose={() => { if (!saving) setCheckoutRecovery(null); }}><p>This sale may already have reached the server. Finish using its saved details to avoid charging twice.</p><p>{status}</p><button className="btn primary" disabled={saving} onClick={() => void finishSubmission(checkoutRecovery.key, checkoutRecovery.draft)}>Check and finish checkout</button></Dialog>}
    {askTable&&<Dialog title={`Select ${askTable.name}?`} onClose={()=>setAskTable(null)}><p>Start an order for {askTable.name}?</p><div className="sheet-actions"><button className="btn" onClick={()=>setAskTable(null)}>No</button><button className="btn primary" onClick={()=>{startOrder(askTable);setAskTable(null);}}>Yes, {askTable.name}</button></div></Dialog>}
    {lockOpen&&<Dialog title="Confirm order" onClose={()=>setLockOpen(false)}><p>{table?.name??'Takeout'} · {cartLines.reduce((n,l)=>n+l.qty,0)} items · {money(total)}</p><p className="hint">Confirm the order before payment. You can still return to edit it.</p><div className="sheet-actions"><button className="btn" onClick={()=>setLockOpen(false)}>Edit order</button><button className="btn primary" onClick={()=>{setStep('pay');setLockOpen(false);}}>Yes, continue to payment</button></div></Dialog>}
    {printAsk&&<Dialog title={printAsk.status==='open'?'Print cashier order copy?':'Print receipt?'} onClose={()=>{printReceipt(printAsk,false,false);setPrintAsk(null);}}><p>{printAsk.status==='open'?'UNPAID ORDER COPY':'Receipt'} #{formatReceipt(printAsk)??'(saved offline)'} · Total {money(printAsk.total_cents)} · Change {money(printAsk.change_cents??0)}</p><p className="hint">{receiptNeedsSlip?'Preparation tickets will print too. Take each to its marked station.':''}</p><div className="sheet-actions"><button className="btn" onClick={()=>{printReceipt(printAsk,false,false);setPrintAsk(null);}}>No</button><button className="btn primary" onClick={()=>{printReceipt(printAsk);setPrintAsk(null);}}>Yes, print</button></div></Dialog>}
    <Toast text={toast}/>
    {noteLineKey&&cart[noteLineKey]&&<ItemNoteEditor name={portionLabel(cart[noteLineKey])} qty={cart[noteLineKey].qty} initial={cart[noteLineKey].note} onClose={()=>setNoteLineKey(null)} onSave={(note,one)=>{cartHistory.current.push({...cart});setCart(current=>{const line=current[noteLineKey];if(!line)return current;if(one&&line.qty>1)return {...current,[noteLineKey]:{...line,qty:line.qty-1},[rid()]:{...line,id:undefined,qty:1,note}};return {...current,[noteLineKey]:{...line,note}};});setNoteLineKey(null);}}/>}
    {portion&&<Dialog title="Weight / price" onClose={()=>setPortion(null)}><PortionEditor item={portion.item} initial={portion.key?cart[portion.key]:undefined} onSave={savePortion} onClose={()=>setPortion(null)}/></Dialog>}
    {connectOpen&&<ConnectScreens onClose={()=>setConnectOpen(false)} loadAddress={()=>api<{lanUrl:string|null}>('/api/connect-info')}/>}
    {newOpen&&<Dialog title="New menu item" onClose={()=>setNewOpen(false)}><form onSubmit={submitMenu}><p className="hint">The owner has to approve it before it can be sold.</p><label>Name<input name="name" required maxLength={60}/></label><label>Category<input name="category" required maxLength={30} list="menu-categories"/></label><datalist id="menu-categories">{categories.filter(c=>c!=='All').map(c=><option key={c}>{c}</option>)}</datalist><label>Pricing<select value={newPricingMode} onChange={e=>setNewPricingMode(e.target.value as 'fixed'|'weight')}><option value="fixed">Fixed menu price</option><option value="weight">By weight - Employee enters price</option></select></label>{newPricingMode==='fixed'&&<label>Price<input name="price" type="number" min="0.01" step="0.01" required placeholder="0.00"/></label>}<label className="check"><input name="kitchen" type="checkbox" defaultChecked/> Kitchen prepares this</label><div className="sheet-actions"><button type="button" className="btn ghost" onClick={()=>setNewOpen(false)}>Cancel</button><button className="btn primary" disabled={saving}>{saving?'Saving…':'Send for approval'}</button></div></form></Dialog>}
    {voidOrder&&<Dialog title={`Void receipt #${formatReceipt(voidOrder)}`} onClose={()=>setVoidOrder(null)}><form onSubmit={submitVoid}><p className="hint">{money(voidOrder.total_cents)} · This receipt stays on record but no longer counts as a sale.</p><div className="reason-chips">{['Customer changed their mind','Wrong order rung up','Duplicate sale'].map(r=><button type="button" className="chip" key={r} onClick={e=>{const input=(e.currentTarget.form?.elements.namedItem('reason') as HTMLInputElement);if(input)input.value=r;}}>{r}</button>)}</div><label>Reason<input name="reason" required maxLength={200}/></label><div className="sheet-actions"><button type="button" className="btn ghost" onClick={()=>setVoidOrder(null)}>Keep receipt</button><button className="btn danger">Void receipt</button></div></form></Dialog>}
    {quantityLineKey&&cart[quantityLineKey]&&<QuantityEditor name={portionLabel(cart[quantityLineKey])} qty={cart[quantityLineKey].qty} onClose={()=>setQuantityLineKey(null)} onSave={qty=>{setQty(quantityLineKey,qty-cart[quantityLineKey].qty);setQuantityLineKey(null);}}/>}
    {discountOpen&&<Dialog title="Discount" onClose={()=>setDiscountOpen(false)}><DiscountEditor discount={manualDiscount} lines={cartLines} guests={table?.guests??1} onEligibleChange={quantities=>setCart(current=>Object.fromEntries(Object.entries(current).map(([key,line],n)=>[key,{...line,discount_eligible_qty:quantities[n]}])))} onSave={discount=>{discountHistory.current.push(manualDiscount);setManualDiscount(discount);setDiscountOpen(false);}} onClose={()=>setDiscountOpen(false)}/></Dialog>}
    {printerOpen&&<ReceiptPrinterSettings printing={printing} station={station} onClose={()=>setPrinterOpen(false)}/>}
    {unpaidOpen&&<Dialog title="Unpaid orders" onClose={()=>setUnpaidOpen(false)}><div className="unpaid-orders">{unpaid.map(o=><button className="btn" key={o.id} onClick={()=>{setUnpaidOpen(false);openUnpaid(o);}}>Pay {o.receipt_label} - {o.table_name??'Takeout'} - {money(o.total_cents)}</button>)}</div><button className="btn" onClick={()=>setUnpaidOpen(false)}>Back to tables</button></Dialog>}
    {billTable&&<TableBill table={billTable} online={state==='Live'} printingBusy={printing.busy} onClose={()=>setBillTable(null)} onAdd={()=>{const t=billTable;setBillTable(null);setAskTable({id:t.id,name:t.name,guests:t.party?.guests??1,tag:(t.party?.customer_tag as any)??null,seatedAt:t.party?.seated_at??new Date().toISOString()});}} onPaid={result=>{const ids=new Set(result.receipts.map((o:any)=>o.id));for(const [key,draft] of Object.entries(drafts.current.current.entries))if(draft.completedOrder&&ids.has(draft.completedOrder.id))clearFinishedDraft(key);setBillTable(null);void loadTables();void loadToday();notify('Bill out saved for '+billTable.name);}} onPrint={order=>{void printing.send(order,{receipt:true,slip:false});}}/>}
    <PrintProblem printing={printing}/>
    <BrowserReceipt order={lastReceipt} config={menuData?.receipt} paper={printing.paper} logo={printing.logo} parts={printing.parts}/>
  </div>;
}
function Table({ headers, children }: { headers: string[]; children: React.ReactNode }) { return <div className="table-wrap"><table><thead><tr>{headers.map(h=><th key={h}>{h}</th>)}</tr></thead><tbody>{children}</tbody></table></div>; }
function Inventory() {
  const {user,ready}=useSession('inventory'),[items,setItems]=useState<InventoryItem[]>([]),[query,setQuery]=useState(''),[editing,setEditing]=useState<InventoryItem|null>(null),[adding,setAdding]=useState(false); const {toast,notify}=useToast();
  const load=useCallback(()=>api<InventoryItem[]>('/api/inventory').then(setItems).catch(()=>{}),[]);const event=useCallback((e:string)=>{if(e==='inventory.updated')void load();},[load]);const state=useLive(event);useEffect(()=>{void load();window.addEventListener('dining.business',load);return()=>window.removeEventListener('dining.business',load);},[load]);
  const shown=items.filter(i=>i.name.toLowerCase().includes(query.toLowerCase())).sort((a,b)=>Number(b.low)-Number(a.low)||a.name.localeCompare(b.name));
  async function updateStock(e:FormEvent<HTMLFormElement>){e.preventDefault();if(!editing)return;const f=new FormData(e.currentTarget);try{await api(`/api/inventory/${editing.id}/stock`,{method:'POST',body:{expectedVersion:editing.version,kind:f.get('kind'),amount:Number(f.get('amount')),note:f.get('note')}});setEditing(null);notify('Stock updated');void load();}catch(e){notify((e as Error).message);}}
  async function addItem(e:FormEvent<HTMLFormElement>){e.preventDefault();const f=new FormData(e.currentTarget);try{await api('/api/inventory/items',{method:'POST',body:{name:f.get('name'),unit:f.get('unit'),quantity:Number(f.get('quantity')),threshold:Number(f.get('threshold'))}});setAdding(false);notify('Inventory item added');void load();}catch(e){notify((e as Error).message);}}
  if(!ready)return <div className="loading">Loading inventory…</div>;
  return <div className="inventory-page"><TopBar subtitle="Inventory" state={state} user={user}/><main className="stock"><div className="stock-tools"><input className="search" type="search" placeholder="Find an item" value={query} onChange={e=>setQuery(e.target.value)}/><button className="btn primary" onClick={()=>setAdding(true)}>+ Add item</button></div><p className="hint">Tap an item to count it, add a delivery, or take out what was used or thrown away. Low stock is added to the owner’s buying list.</p><div className="stock-list">{shown.map(i=><button className={`stock-item ${i.low?'low':''}`} key={i.id} onClick={()=>setEditing(i)}><span className="si-name">{i.name}</span><span className="si-qty">{peso(i.quantity)} <small>{i.unit}</small></span><span className="si-meta">{i.low&&<span className="pill void">Low · reorder</span>} reorder below {peso(i.threshold)} {i.unit} · {i.updated_by} {time(i.updated_at)}</span></button>)}{!shown.length&&<p className="empty">No stock items match.</p>}</div>{STORE==='ambiente'&&<DiningHistory role={user?.role??'inventory'} refresh={async()=>{await load();}}/>}</main><Toast text={toast}/>{editing&&<Dialog title={editing.name} onClose={()=>setEditing(null)}><p className="hint">Recorded: {peso(editing.quantity)} {editing.unit} · reorder below {peso(editing.threshold)} {editing.unit}</p><form onSubmit={updateStock}><div className="stock-kinds">{[['count','Count','How much is there now'],['received','Received','A delivery came in'],['used','Used / wasted','Take some out']].map(([v,l,d])=><label key={v}><input type="radio" name="kind" value={v} defaultChecked={v==='count'}/><span>{l}<small>{d}</small></span></label>)}</div><label>Amount<input name="amount" inputMode="decimal" required/></label><p className="hint">Unit: {editing.unit}</p><label>Note (optional)<input name="note" maxLength={140}/></label><div className="sheet-actions"><button type="button" className="btn ghost" onClick={()=>setEditing(null)}>Cancel</button><button className="btn primary">Save</button></div></form></Dialog>}{adding&&<Dialog title="New stock item" onClose={()=>setAdding(false)}><form onSubmit={addItem}><label>Name<input name="name" required maxLength={60}/></label><label>Unit<input name="unit" aria-label="Unit" list="units" required/><datalist id="units"><option>kg</option><option>g</option><option>L</option><option>mL</option><option>pcs</option><option>packs</option><option>bottles</option></datalist></label><label>In stock now<input name="quantity" type="number" min="0" step="0.001" required/></label><label>Reorder when below<input name="threshold" type="number" min="0" step="0.001" required/></label><div className="sheet-actions"><button type="button" className="btn ghost" onClick={()=>setAdding(false)}>Cancel</button><button className="btn primary">Add item</button></div></form></Dialog>}</div>;
}
function Admin() {
  const pages = [['dashboard','Overview'],['sales','Sales & receipts'],['performance','Trends & events'],['tables','Tables & menu'],['inventory','Inventory'],['staff','Staff & access'],['live','Live panel']];
  const [adminPage,setAdminPage]=useState(() => location.hash.slice(1) || 'dashboard');
  useEffect(()=>{const change=()=>setAdminPage(location.hash.slice(1)||'dashboard');window.addEventListener('hashchange',change);return()=>window.removeEventListener('hashchange',change);},[]);
  const visible=(page:string)=>adminPage===page;
  const {user,ready}=useSession('admin'),[report,setReport]=useState<DayReport|null>(null),[day,setDay]=useState(''),[history,setHistory]=useState<any[]>([]),[unit,setUnit]=useState<'week'|'month'|'year'|'calendar'>('month'),[anchor,setAnchor]=useState(localDay()),[period,setPeriod]=useState<any>(null),[requests,setRequests]=useState<any[]>([]),[security,setSecurity]=useState<any>(null),[inventory,setInventory]=useState<any>(null),[expanded,setExpanded]=useState<number|null>(null),[newEvent,setNewEvent]=useState(false); const {toast,notify}=useToast();
  const [menuItems,setMenuItems]=useState<MenuItem[]>([]),[recipes,setRecipes]=useState<any[]>([]),[liveTick,setLiveTick]=useState(0),[screens,setScreens]=useState<Record<string,number>|null>(null),[ownerEdit,setOwnerEdit]=useState<Order|null>(null),[ownerVoid,setOwnerVoid]=useState<Order|null>(null);
  const [adminTables,setAdminTables]=useState<DiningTable[]>([]);
  const [itemRanking, setItemRanking] = useState<Ranking>('quantity');
  useEffect(() => {
    const selected = (event: Event) => {
      const detail = (event as CustomEvent<{date: string; ranking: Ranking}>).detail;
      setDay(detail.date); setItemRanking(detail.ranking); location.hash = 'sales';
      void api<DayReport>('/api/admin/day?date=' + detail.date).then(setReport);
    };
    window.addEventListener('rairock.sales-date', selected);
    return () => window.removeEventListener('rairock.sales-date', selected);
  }, []);
  const [storeOverview,setStoreOverview]=useState<{date:string;stores:{id:string;name:string;summary:Summary}[]}|null>(null);
  const loadDay=useCallback(async(d=day)=>setReport(await api(`/api/admin/day${d?`?date=${d}`:''}`)),[day]);const loadPeriod=useCallback(async()=>setPeriod(await api(`/api/admin/period?unit=${unit==='calendar'?'year':unit}${unit==='calendar'?'&daily=1':''}&date=${anchor}`)),[unit,anchor]);
  const refresh=useCallback(()=>{setLiveTick(t=>t+1);void api('/api/admin/menu').then(setMenuItems).catch(()=>{});void api('/api/admin/recipes').then(setRecipes).catch(()=>{});void api('/api/admin/screens').then(setScreens).catch(()=>{});void api<DiningTable[]>('/api/admin/tables').then(setAdminTables).catch(()=>{});void loadDay();void loadPeriod();void api('/api/admin/history?days=30').then(setHistory).catch(()=>{});void api('/api/admin/menu-requests').then(setRequests).catch(()=>{});void api('/api/admin/security').then(setSecurity).catch(()=>{});void api('/api/admin/inventory').then(setInventory).catch(()=>{});if(STORE==='ambiente')void api('/api/admin/stores').then(setStoreOverview).catch(()=>{});},[loadDay,loadPeriod]);
  const onEvent=useCallback((e:string,data:any)=>{if(e==='screens.updated')setScreens(data);if(['order.created','order.updated','ticket.updated','menu.requested','menu.updated','inventory.updated','security.updated','stores.updated','tables.updated'].includes(e))refresh();if(e==='inventory.low'){const message=`Low stock: ${data.name} is at ${peso(data.quantity)} ${data.unit}`;notify(message);if(document.hidden&&'Notification'in window&&Notification.permission==='granted')new Notification(`${STORE_NAME} · time to buy`,{body:message,icon:STORE==='rairock'?'/rairock/brand/icon-512.png':'/brand/icon-192.png'});}if(e==='menu.requested'&&document.hidden&&'Notification'in window&&Notification.permission==='granted')new Notification(`${STORE_NAME} · approval needed`,{body:`New menu item: ${data.name}`,icon:STORE==='rairock'?'/rairock/brand/icon-512.png':'/brand/icon-192.png'});},[refresh,notify]);const state=useLive(onEvent);
  useEffect(()=>{if(!ready)return;refresh();},[ready,refresh]);useEffect(()=>{if(ready)void loadPeriod();},[ready,loadPeriod]);
  if(!ready)return <div className="loading">Opening dashboard…</div>;
  const s=report?.summary;const d=period;const maxSales=Math.max(1,...(d?.buckets??[]).map((b:any)=>b.gross_cents));
  async function decide(id:number,decision:'approve'|'reject',form?:HTMLFormElement){let body:any={decision};if(form){const f=new FormData(form);body={...body,name:f.get('name'),category:f.get('category'),priceCents:Math.round(Number(f.get('price'))*100)};}try{await api(`/api/admin/menu-requests/${id}`,{method:'POST',body});notify(decision==='approve'?'Menu item approved':'Menu request rejected');refresh();}catch(e){notify((e as Error).message);}}
  async function addStaff(e:FormEvent<HTMLFormElement>){e.preventDefault();const f=new FormData(e.currentTarget);try{const d=await api<any>('/api/admin/staff',{method:'POST',body:{name:f.get('name'),role:f.get('role')}});notify(`Setup code for ${d.name}: ${d.code.slice(0,4)} ${d.code.slice(4)} · expires ${time(d.expiresAt)}`);refresh();}catch(e){notify((e as Error).message);}}
  async function updateThreshold(item:any,threshold:number){try{await api(`/api/admin/inventory/${item.id}`,{method:'PATCH',body:{expectedVersion:item.version,threshold}});refresh();}catch(e){notify((e as Error).message);}}
  async function removeStaff(m:any){if(!confirm(`Remove ${m.name}? They will be signed out everywhere.`))return;try{await api(`/api/admin/staff/${m.id}`,{method:'DELETE'});refresh();}catch(e){notify((e as Error).message);}}
  async function setupCode(m:any){try{const d=await api<any>(`/api/admin/staff/${m.id}/code`,{method:'POST'});notify(`Setup code for ${d.name}: ${d.code.slice(0,4)} ${d.code.slice(4)} · expires ${time(d.expiresAt)}`);}catch(e){notify((e as Error).message);}}
  async function uploadOwnerKey(){try{const {options,challengeId}=await api<any>('/api/admin/passkeys/options',{method:'POST',body:{}});const response=await startRegistration({optionsJSON:options});await api('/api/passkeys/register',{method:'POST',body:{challengeId,response,device:'This device'}});notify('Owner passkey added');refresh();}catch(e){notify((e as Error).message);}}
  async function addCustomEvent(e:FormEvent<HTMLFormElement>){e.preventDefault();const f=new FormData(e.currentTarget);try{await api('/api/admin/events',{method:'POST',body:{name:f.get('name'),start:f.get('start'),end:f.get('end'),kind:f.get('kind'),note:f.get('note')}});setNewEvent(false);void loadPeriod();}catch(e){notify((e as Error).message);}}
  async function toggleEvent(e:EventRow,hidden:boolean){try{await api('/api/admin/events/visibility',{method:'POST',body:{key:e.key,hidden}});void loadPeriod();}catch(err){notify((err as Error).message);}}
  async function deleteEvent(e:EventRow){try{await api(`/api/admin/events/${e.custom_id}`,{method:'DELETE'});void loadPeriod();}catch(err){notify((err as Error).message);}}
  const jumpDay=(v:string)=>{location.hash='sales';setDay(v);void api(`/api/admin/day?date=${v}`).then(setReport);};
  return <div className="admin-page owner-layout"><TopBar subtitle="Owner’s dashboard" state={state} user={user} onLogout={logout}><button className="btn ghost small" onClick={async()=>{if('Notification'in window)await Notification.requestPermission();}}>Turn on alerts</button></TopBar>{<aside className="owner-sidebar"><nav aria-label="Admin pages">{pages.map(([id,label],i)=><a key={id} href={'#'+id} aria-current={adminPage===id?'page':undefined}><span aria-hidden="true">{['▦','▤','↗','◫','▧','◎'][i]??'◉'}</span>{label}{id==='tables'&&requests.length>0&&<b>{requests.length}</b>}</a>)}</nav><div className="owner-shortcuts"><small>SERVICE SCREENS</small><a href="/rairock/terminal">General terminal</a><a href="/rairock/pos">Open POS ↗</a><a href="/rairock/kitchen">Open kitchen ↗</a></div></aside>}<main className="admin">
    {adminPage==='dashboard'&&<KpiDashboard/>}
    {adminPage==='live'&&<LivePanel tables={adminTables} lowStock={(inventory?.items??[]).filter((i:any)=>i.low)} liveTick={liveTick} screens={screens}/>}
    {adminPage==='performance'&&<TableHeatmap tables={adminTables}/>}
    {adminPage==='inventory'&&<section className="panel"><RecipeEditor menu={menuItems} stock={inventory?.items??[]} recipes={recipes} onSaved={refresh} notify={notify}/></section>}
    {adminPage==='staff'&&<section className="panel"><OwnerPassword notify={notify}/></section>}
    {ownerEdit&&<ReceiptEditor order={ownerEdit} menu={menuItems} onClose={()=>setOwnerEdit(null)} onSaved={refresh} notify={notify}/>}
    {ownerVoid&&<VoidDialog order={ownerVoid} onClose={()=>setOwnerVoid(null)} onSaved={refresh} notify={notify}/>}
    {adminPage==='tables'&&<TablesAdmin tables={adminTables} refresh={refresh} notify={notify}/>}
    {adminPage==='tables'&&<MenuEditor menu={menuItems} refresh={refresh} notify={notify}/>}
    {visible('tables')&&<>    {requests.length>0&&<section className="panel requests"><h2>Menu approvals <span className="pill new">{requests.length} waiting</span></h2><p className="hint">Review name, category and price before approving.</p><div className="request-list">{requests.map(r=><form className="request" key={r.id} onSubmit={e=>{e.preventDefault();void decide(r.id,'approve',e.currentTarget);}}><label>Name<input name="name" defaultValue={r.name}/></label><label>Category<input name="category" defaultValue={r.category}/></label><label>Price<input name="price" type="number" step="0.01" defaultValue={(r.price_cents/100).toFixed(2)}/></label><div className="request-actions"><button type="button" className="btn ghost" onClick={()=>void decide(r.id,'reject')}>Reject</button><button className="btn primary">Approve</button></div></form>)}</div></section>}
</>}
    {visible('sales')&&<>
    {storeOverview&&<section className="panel"><h2>Both stores · today</h2><div className="admin-columns">{storeOverview.stores.map(store=><div className="tile" key={store.id}><div className="label">{store.name}</div><div className="value">{money(store.summary.gross_cents)}</div><div className="delta">{store.summary.order_count} receipts · {store.summary.void_count} voids</div><a className="btn small" href={store.id==='rairock'?'/rairock/admin':'/admin'}>Open {store.name} admin</a></div>)}</div></section>}
    <div className="day-nav"><NavigationArrow direction="previous" label="Previous day" onClick={()=>jumpDay(shiftDate(report?.date??todayDate(),-1))}/><h1>{report?.isToday?'Today':dateLabel(report?.date)}</h1><NavigationArrow direction="next" label="Next day" disabled={report?.isToday} onClick={()=>jumpDay(shiftDate(report?.date??todayDate(),1))}/><input type="date" value={report?.date??''} max={todayDate()} onChange={e=>jumpDay(e.target.value)}/>{!report?.isToday&&<button className="btn small" onClick={()=>{setDay('');void api('/api/admin/day').then(setReport);}}>Back to today</button>}</div>
    {s&&<div className="tiles"><Metric label="Gross sales" value={money(s.gross_cents)}/><Metric label="Receipts" value={s.order_count}/><Metric label="Average sale" value={s.order_count?money(Math.round(s.gross_cents/s.order_count)):'—'}/><Metric label="Voided" value={`${s.void_count} · ${money(s.void_cents)}`}/></div>}
    <div className="admin-columns"><Panel title="Items sold"><RankingControl value={itemRanking} onChange={setItemRanking}/><p>Item sales before receipt discounts and tax. Voids excluded.</p><Table headers={['Rank','Item','Qty','Sales']}>{rankItems(report?.topItems??[],itemRanking).map((i,index)=><tr key={i.name}><td>{index+1}</td><td>{i.name}</td><td className="num">{i.qty}</td><td className="num">{money(i.revenue_cents)}</td></tr>)}</Table></Panel><Panel title={<>Receipts <span className="pill">Tap a row for details</span></>}><Table headers={['Receipt','Time','Items','Status','Kitchen','Total']}>{report?.orders.map(o=><React.Fragment key={o.id}><tr className={`receipt ${o.status==='voided'?'voided':''}`} onClick={()=>setExpanded(expanded===o.id?null:o.id)}><td>#{o.receipt_label??o.receipt_no}{o.station==='barista'&&<span className="pill">barista</span>}</td><td>{time(o.created_at)}</td><td className="num">{o.items.reduce((n,i)=>n+i.qty,0)}</td><td><span className={`pill ${o.status==='voided'?'void':o.edit_count?'':'ready'}`}>{o.status==='voided'?'voided':o.edit_count?'edited':'paid'}</span></td><td>{o.kitchen_status}</td><td className="num">{money(o.total_cents)}</td></tr>{expanded===o.id&&<tr className="detail"><td colSpan={6}><div className="sheet-actions">{o.status!=='voided'&&<><button className="btn" onClick={()=>setOwnerEdit(o)}>Edit receipt</button><button className="btn danger-outline" onClick={()=>setOwnerVoid(o)}>Void receipt</button></>}</div><ul className="detail-items">{o.items.map((i,n)=><li key={n}><span>{i.qty} × {portionLabel(i)} @ {money(i.unit_price_cents??0)}</span><span>{money(i.qty*(i.unit_price_cents??0))}</span></li>)}{!!o.discount_cents&&<><li><span>Subtotal</span><span>{money(o.subtotal_cents)}</span></li><li><span>Discount {JSON.parse(o.discount_json??'null')?.label}</span><span>−{money(o.discount_cents)}</span></li><li>{JSON.parse(o.discount_json??'null')?.reason}</li><li><span>Tax</span><span>{money(o.tax_cents)}</span></li></>}<li><strong>Total</strong><strong>{money(o.total_cents)}</strong></li>{o.staff_name&&<li>Rung up by {o.staff_name}</li>}{o.void_reason&&<li>Void reason: {o.void_reason}</li>}</ul></td></tr>}</React.Fragment>)}</Table></Panel></div>
    <div className="admin-columns"><Panel title="Activity log"><ul className="log-list">{report?.logs.map((l:any)=><li key={l.id}><span className="log-time">{time(l.at)}</span><b className="log-actor">{l.actor_name??l.actor}</b><span>{l.message}</span></li>)}</ul></Panel><Panel title="Daily performance · last 30 days"><Table headers={['Date','Receipts','Gross sales','Voids']}>{history.map(h=><tr key={h.date} className="history-row" onClick={()=>jumpDay(h.date)}><td>{dateLabel(h.date)}</td><td>{h.order_count}</td><td>{money(h.gross_cents)}</td><td>{h.void_count||'—'}</td></tr>)}</Table></Panel></div>
    </>}
    {visible('performance')&&<section className="panel perf"><div className="perf-head"><h2>Performance</h2><div className="perf-units">{(['week','month','year','calendar'] as const).map(u=><button className={`chip ${unit===u?'active':''}`} key={u} onClick={()=>setUnit(u)}>{u==='calendar'?'Full calendar':u[0].toUpperCase()+u.slice(1)}</button>)}</div><div className="perf-nav"><NavigationArrow direction="previous" label="Previous period" onClick={()=>setAnchor(shiftAnchor(anchor,unit,-1))}/><strong>{d?.start?dateLabel(d.start):dateLabel(anchor)}</strong><NavigationArrow direction="next" label="Next period" onClick={()=>setAnchor(shiftAnchor(anchor,unit,1))}/><input type="date" value={anchor} max={todayDate()} onChange={e=>setAnchor(e.target.value)}/></div></div>{d&&<><div className="tiles perf-tiles"><Metric label="Gross sales" value={money(d.summary?.gross_cents)} note={periodChange(d.summary?.gross_cents,d.previous?.gross_cents,d.unit)}/><Metric label="Receipts" value={d.summary?.order_count??0} note={periodChange(d.summary?.order_count,d.previous?.order_count,d.unit)}/><Metric label="Average sale" value={d.summary?.order_count?money(Math.round(d.summary.gross_cents/d.summary.order_count)):'—'}/><Metric label="Average per day" value={d.elapsedDays?money(Math.round(d.summary.gross_cents/d.elapsedDays)):'—'} note={`${d.summary?.trading_days??0} of ${d.elapsedDays} days with sales`}/><Metric label="Voided" value={`${d.summary?.void_count??0} · ${money(d.summary?.void_cents??0)}`}/></div>{unit==='calendar'?<FullCalendar period={d} onDay={jumpDay}/>:<div className="chart-bars">{d.buckets?.map((b:any)=><button className="chart-bar" key={b.key} title={`${b.key}: ${money(b.gross_cents)}`} onClick={()=>unit!=='year'&&jumpDay(b.key)}><span style={{height:`${Math.max(2,b.gross_cents/maxSales*100)}%`}}/><small>{unit==='year'?b.key.slice(5):b.key.slice(-2)}</small></button>)}</div>}<div className="perf-columns"><div><h3>Summary</h3><ul className="insights">{periodInsights(d).map((line,i)=><li key={i}>{line}</li>)}</ul></div><div><h3>Best sellers</h3><Table headers={['Item','Qty','Sales']}>{d.topItems?.map((i:any)=><tr key={i.name}><td>{i.name}</td><td>{i.qty}</td><td>{money(i.revenue_cents)}</td></tr>)}</Table></div></div><EventsBlock events={d.events??[]} onToggle={toggleEvent} onDelete={deleteEvent} onAdd={()=>setNewEvent(true)}/><details className="perf-table"><summary>Show the numbers as a table</summary><Table headers={[d.unit==='year'?'Month':'Day','Receipts','Gross sales','Average sale','Voids']}>{d.buckets?.filter((b:any)=>!b.future).map((b:any)=><tr key={b.key}><td>{b.key}</td><td>{b.order_count}</td><td>{money(b.gross_cents)}</td><td>{b.order_count?money(Math.round(b.gross_cents/b.order_count)):'—'}</td><td>{b.void_count||'—'}</td></tr>)}</Table></details></>}</section>
    }
    {visible('staff')&&<section className="panel security"><h2>Staff & sign-in</h2><p className="hint">Each person can use Face ID, Touch ID, or a fingerprint passkey. Biometric data stays on their device.</p><div className="admin-columns"><div><h3>Staff</h3><Table headers={['Name','Screen','Last sign-in','Actions']}>{(security?.staff??[]).map((m:any)=><tr key={m.id}><td>{m.name}</td><td>{roleName[m.role as Role]}</td><td>{m.last_used_at?dateLabel(m.last_used_at.slice(0,10)):'—'}</td><td><button className="btn small" onClick={()=>void setupCode(m)}>Setup code</button> <button className="btn small danger-outline" onClick={()=>void removeStaff(m)}>Remove</button></td></tr>)}</Table><form className="staff-form" onSubmit={addStaff}><input name="name" required placeholder="New staff name"/><select name="role"><option value="pos">Cashier (POS)</option><option value="barista">Barista</option><option value="kitchen">Kitchen</option><option value="inventory">Inventory</option></select><button className="btn primary">Add</button></form></div><div><h3>Your sign-in (owner)</h3><ul className="device-list">{(security?.passkeys??[]).filter((p:any)=>p.role==='admin').map((p:any)=><li key={p.id}>{p.device??'Device'} · added {dateLabel(p.created_at?.slice(0,10))}<button className="link danger-link" onClick={async()=>{await api(`/api/admin/passkeys/${encodeURIComponent(p.id)}`,{method:'DELETE'});refresh();}}>Forget device</button></li>)}</ul><button className="btn" onClick={()=>void uploadOwnerKey()}>Set up Face ID / Touch ID on this device</button><SharedPins security={security} refresh={refresh} notify={notify} request={(url,options)=>api(url,options)}/></div></div></section>
    }
    {visible('inventory')&&<section className="panel"><h2>Inventory <span className="pill">{inventory?.items?.filter((i:any)=>i.low).length??0} to buy</span><a className="btn small inv-open" href={storeUrl('/inventory')}>Open inventory screen</a></h2>{inventory?.items?.some((i:any)=>i.low)&&<div className="to-buy"><h3>To buy</h3>{inventory.items.filter((i:any)=>i.low).map((i:any)=><div key={i.id}>{i.name} — {peso(i.quantity)} {i.unit} left · reorder below {peso(i.threshold)}</div>)}</div>}<div className="table-wrap"><Table headers={['Item','On hand','Reorder below','Updated','']} >{inventory?.items?.map((i:any)=><tr className={i.low?'inv-low':''} key={i.id}><td>{i.name}</td><td>{peso(i.quantity)} {i.unit}</td><td><input className="inv-threshold" type="number" min="0" step="0.001" defaultValue={i.threshold} onBlur={e=>Number(e.target.value)!==i.threshold&&void updateThreshold(i,Number(e.target.value))}/></td><td>{i.updated_by} · {time(i.updated_at)}</td><td><button className="btn small danger-outline" onClick={async()=>{if(confirm(`Stop tracking ${i.name}?`)){await api(`/api/admin/inventory/${i.id}`,{method:'DELETE'});refresh();}}}>Remove</button></td></tr>)}</Table></div><h3>Recent stock changes</h3><ul className="log-list">{inventory?.log?.map((l:any)=><li key={l.id}><span className="log-time">{time(l.at)}</span><b className="log-actor">{l.actor_name??l.actor}</b><span>{l.name} {l.kind} {l.note&&`· ${l.note}`}</span></li>)}</ul></section>
    }
  </main><Toast text={toast}/>{newEvent&&<Dialog title="Add an event" onClose={()=>setNewEvent(false)}><form onSubmit={addCustomEvent}><label>Event name<input name="name" maxLength={60} required/></label><label>From<input name="start" type="date" required/></label><label>To<input name="end" type="date" required/></label><label>Where<select name="kind"><option value="iligan">★ Iligan City</option><option value="national">● Philippines</option></select></label><label>Note (optional)<input name="note"/></label><div className="sheet-actions"><button type="button" className="btn ghost" onClick={()=>setNewEvent(false)}>Cancel</button><button className="btn primary">Add event</button></div></form></Dialog>}</div>;
}
function EventsBlock({events,onToggle,onDelete,onAdd}:{events:EventRow[];onToggle:(e:EventRow,h:boolean)=>void;onDelete:(e:EventRow)=>void;onAdd:()=>void}){return <div className="events-block"><h3>Events & holidays <button className="btn small" onClick={onAdd}>Add an event</button></h3><Table headers={['Event','Dates','Sales/day','vs normal','vs last year','']} >{events.filter(e=>!e.hidden).map(e=><tr key={e.key??e.custom_id}><td><span className={`ev-mark ${e.kind}`}>{e.kind==='iligan'?'★':'●'}</span> {e.name}<div className="ev-note">{e.note}</div></td><td>{e.start} – {e.end}</td><td>{e.during?money(e.during.per_day_cents):'—'}</td><td>{e.lift_pct==null?'—':`${e.lift_pct>0?'+':''}${e.lift_pct}%`}</td><td>{e.last_year?money(e.last_year.per_day_cents):'—'}</td><td>{e.custom_id?<button className="link danger-link" onClick={()=>onDelete(e)}>Delete</button>:<button className="link" onClick={()=>onToggle(e,true)}>Hide</button>}</td></tr>)}</Table><details><summary>Hidden built-in events</summary>{events.filter(e=>e.hidden).map(e=><button className="link" key={e.key} onClick={()=>onToggle(e,false)}>Show {e.name}</button>)}</details></div>;}
function FullCalendar({period,onDay}:{period:any;onDay:(d:string)=>void}){const daily=period.days??[],events=period.events??[];return <div className="full-calendar"><p className="hint">Tap a day to open its report.</p><div className="fc-months">{Array.from({length:12},(_,m)=>{const month=`${period.start.slice(0,4)}-${String(m+1).padStart(2,'0')}`,days=daily.filter((d:any)=>d.key.startsWith(month)),lead=new Date(`${month}-01T12:00:00`).getDay(),countDays=new Date(Number(month.slice(0,4)),m+1,0).getDate();const dayMap=new Map(days.map((d:any)=>[Number(d.key.slice(-2)),d]));return <section className="fc-month" key={month}><header><button className="link fc-month-name" onClick={()=>onDay(`${month}-01`)}>{new Date(`${month}-01T12:00:00`).toLocaleDateString('en-PH',{month:'long'})}</button></header><div className="fc-grid">{['S','M','T','W','T','F','S'].map((d,i)=><span className="fc-head" key={`${d}${i}`}>{d}</span>)}{Array.from({length:lead},(_,i)=><span className="fc-blank" key={`blank-${i}`}/>)}{Array.from({length:countDays},(_,i)=>{const n=i+1,key=`${month}-${String(n).padStart(2,'0')}`,day=dayMap.get(n) as any,evt=events.find((e:EventRow)=>e.start<=key&&e.end>=key);return <button title={`${key} · ${money(day?.gross_cents??0)}${evt?` · ${evt.name}`:''}`} className={`fc-day heat-${heat(day?.gross_cents??0,daily)} ${evt?`has-event ${evt.kind}`:''} ${day?.future?'future':''}`} key={key} onClick={()=>onDay(key)}>{n}{evt&&<i>{evt.kind==='iligan'?'★':'●'}</i>}</button>;})}</div></section>;})}</div><div className="event-key"><span className="ev-mark iligan">★</span> Iligan City <span className="ev-mark national">●</span> Philippines</div></div>;}
function heat(n:number,days:any[]){if(!n)return 0;const values=days.map(d=>d.gross_cents).filter(Boolean).sort((a,b)=>a-b);return Math.min(5,Math.max(1,Math.ceil(values.indexOf(n)/Math.max(1,values.length)*5)));}
function periodChange(now=0,before=0,unit='period'){if(!before)return `No sales to compare with last ${unit}`;const pct=Math.round((now-before)/before*100);return `${pct>0?'▲ ':pct<0?'▼ ':''}${Math.abs(pct)}% vs last ${unit}`;}
function periodInsights(d:any){const out:string[]=[];if(!d.summary?.order_count){out.push('No sales recorded in this period.');return out;}const change=d.previous?.gross_cents?Math.round((d.summary.gross_cents-d.previous.gross_cents)/d.previous.gross_cents*100):null;out.push(change===null?`Sales of ${money(d.summary.gross_cents)} from ${d.summary.order_count} receipts.`:`Sales of ${money(d.summary.gross_cents)} from ${d.summary.order_count} receipts, ${change>=0?'up':'down'} ${Math.abs(change)}% against the previous period.`);const best=(d.buckets??[]).filter((b:any)=>!b.future).reduce((a:any,b:any)=>!a||b.gross_cents>a.gross_cents?b:a,null);if(best){const bestLabel=d.unit==='year'?new Date(`${best.key}-01T12:00:00`).toLocaleDateString('en-PH',{month:'long',year:'numeric'}):dateLabel(best.key);out.push(`Best ${d.unit==='year'?'month':'day'}: ${bestLabel} with ${money(best.gross_cents)} from ${best.order_count} receipts.`);}if(d.topItems?.[0])out.push(`Top seller: ${d.topItems[0].name}, ${d.topItems[0].qty} sold for ${money(d.topItems[0].revenue_cents)}.`);const activeDays=(d.weekdays??[]).filter((w:any)=>w.days>0).map((w:any)=>({...w,avg:w.gross_cents/w.days})).sort((a:any,b:any)=>b.avg-a.avg);if(activeDays.length>1)out.push(`Strongest weekday: ${['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'][activeDays[0].weekday]} (${money(Math.round(activeDays[0].avg))} average); quietest: ${['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'][activeDays.at(-1).weekday]}.`);const hours=d.hours??[];const busy=hours.reduce((best:number,h:any,i:number)=>h.order_count>hours[best].order_count?i:best,0);if(hours.length&&hours[busy].order_count)out.push(`Busiest hour: ${String(busy).padStart(2,'0')}:00–${String((busy+1)%24).padStart(2,'0')}:00 with ${hours[busy].order_count} receipts.`);const categories=d.categories??[];const catTotal=categories.reduce((sum:number,c:any)=>sum+c.revenue_cents,0);if(categories.length>1&&catTotal)out.push(`Category mix: ${categories.slice(0,4).map((c:any)=>`${c.category} ${Math.round(c.revenue_cents/catTotal*100)}%`).join(' · ')}.`);if(d.payday?.payday_per_day_cents!=null&&d.payday?.other_per_day_cents!=null)out.push(`Payday period average: ${money(d.payday.payday_per_day_cents)} per day; other days: ${money(d.payday.other_per_day_cents)}.`);if(d.summary.void_count)out.push(`${d.summary.void_count} receipts voided (${money(d.summary.void_cents)}).`);if(d.summary.edited_count)out.push(`${d.summary.edited_count} receipts were edited after sale.`);return out;}
function todayDate(){return localDay();}
function shiftDate(date:string,days:number){const d=new Date(`${date}T12:00:00`);d.setDate(d.getDate()+days);return d.toISOString().slice(0,10);}
function shiftAnchor(date:string,unit:string,steps:number){const d=new Date(`${date}T12:00:00`);if(unit==='week')d.setDate(d.getDate()+7*steps);else if(unit==='month')d.setMonth(d.getMonth()+steps);else d.setFullYear(d.getFullYear()+steps);return d.toISOString().slice(0,10);}
function App(){
  const path=screenPath();
  const params=new URLSearchParams(location.search);
  const loginRole=(['pos','barista','kitchen','inventory','admin'].includes(params.get('role')??'')?params.get('role'):'admin') as Role;
  useEffect(()=>{
    const role:Role|undefined=path==='/login'||path==='/login.html'?loginRole:(['pos','barista','kitchen','inventory','admin'].includes(path.slice(1))?path.slice(1) as Role:undefined);
    document.title=role?`${STORE_NAME} · ${roleName[role]}`:`${STORE_NAME} · General terminal`;
    if(STORE==='rairock'){
      document.querySelector<HTMLLinkElement>('link[rel="icon"]')?.setAttribute('href','/rairock/brand/icon-512.png');
      document.querySelector<HTMLLinkElement>('link[rel="apple-touch-icon"]')?.setAttribute('href','/rairock/brand/icon-512.png');
      document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')?.setAttribute('content','#08740C');
    }
    if(role){
      let link=document.querySelector<HTMLLinkElement>('link[rel="manifest"]');
      if(!link){link=document.createElement('link');link.rel='manifest';document.head.append(link);}
      link.href=storeUrl(`/${role}.webmanifest`);
    }
  },[path,loginRole]);
  useEffect(()=>{
    if(STORE==='ambiente'&&path!=='/login'&&path!=='/login.html'&&'serviceWorker'in navigator&&window.isSecureContext)void navigator.serviceWorker.register('/sw.js',{scope:'/'}).catch(()=>{});
  },[path]);
  if(path==='/login'||path==='/login.html')return <Login role={loginRole}/>;
  if(path==='/pos')return <Pos role="pos"/>;
  if(path==='/barista')return <UpdatedKitchen station="barista"/>;
  if(path==='/kitchen')return <UpdatedKitchen/>;
  if(path==='/inventory')return <Inventory/>;
  if(path==='/admin')return <Admin/>;
  if(path==='/terminal')return <Picker/>;
  if(path==='/terminal/all')return <Terminal/>;
  return <Picker/>;
}
createRoot(document.getElementById('root')!).render(<React.StrictMode><AppErrorBoundary><App/><TabletInput/><RestartNeeded/><BusinessUndo/></AppErrorBoundary></React.StrictMode>);

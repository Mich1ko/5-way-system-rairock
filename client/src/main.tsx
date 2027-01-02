import { InventoryWorkspace } from './inventory/InventoryWorkspace';
import { CashierStock } from './inventory/CashierStock';
import { ActivityHistory } from './admin/ActivityHistory';
import { SalesReport } from './admin/SalesReport';
import { StaffRoster } from './admin/StaffRoster';
import { ScreenKeyboard } from './shared/ScreenKeyboard';
import { PAYMENT_METHODS } from '../../payment.js';
import { api as sharedApi, logout } from './shared/api';
import { dateLabel, manilaDay as localDay, money, peso, rid, time } from './shared/format';
import { oneAtATime, useLive, useSession, useSettled, useToast, type LiveAsks } from './shared/hooks';
import TableBill, { hasSavedTablePayment } from './tables/TableBill';
import { forgetTablePayment, offlineTablePayments, savedPaymentTable } from './tables/offline-payments';
import { NonCashPayment, PaymentMethodPicker, PaymentTotals, paymentSummary, type PaymentMethod } from './shared/payment';
import { useOfflineTablePayments } from './tables/offline-payments';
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
import { ReceiptEditor } from './admin/ReceiptEditor';
import { VoidDialog } from './admin/VoidDialog';
import { Picker } from './terminal/Picker';
import { Terminal } from './terminal/Terminal';
import { RestartNeeded, Dialog, Table } from './shared/ui';
import TabletInput, { dismissKeyboard } from './tablet-input';

import { PrinterDots, PrinterStrip, usePrinterHolders } from './shared/PrinterStrip';
import { useReceiptPrinting, ReceiptPrinterSettings, PrintProblem, StationPrintAlert, BrowserReceipt } from './printing/ReceiptPrinting';
import { MoreMenu, ConnectScreens } from './connect-screens';
import { TablesBoard } from './tables/TablesBoard';
import { TablesAdmin } from './tables/TablesAdmin';
import type { DiningTable, TableChoice } from './tables/shared';
import { tagName } from './tables/tables';
import './tables/tables.css';
import { KpiDashboard } from './kpi-dashboard';
import './admin-layout.css';
import { AppErrorBoundary } from './app-error-boundary';
import React, { FormEvent, startTransition, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { startAuthentication, startRegistration } from '@simplewebauthn/browser';
import SharedPins from './shared-pins';
import { DiningPos, DiningKitchen, DiningAdmin, DiningHistory } from './dining';
import BusinessUndo from './business-undo';
import DiscountEditor from './discount-editor';
import { totals as diningTotals } from '../../dining-domain.js';
import { discountAfterEdit, discountGiven } from '../../table-bill.js';
import { withMenuDescription } from '../../menu-descriptions.js';
import './styles.css';
import './tablet.css';
import './prototype-features.css';
import './tables/readability.css';
import './ambiente-features.css';
import './sister-features.css';
import './tablet-layout.css';
import { StaffMessages } from './shared/Messages';
import { chime } from './shared/sound';
import type { AdminAccount, DayReport, Order } from './shared/types';
import type { HouseOrder } from './shared/house';
import { HouseRequests, useHouseOrders } from './pos/House';
import { RequestsView, useRequests } from './pos/Requests';
import { ShiftsPanel } from './pos/Shifts';
import { TillMenu } from './pos/TillMenu';
import { DayRates } from './pos/DayRates';
import { TableParty } from './tables/TableParty';
import { AccountsPanel } from './admin/AccountsPanel';
import { AdminChat, useAdminChats } from './admin/AdminChat';
import { AdminMessages, ReplyAlert } from './admin/AdminMessages';
import { HouseAlert, HousePage, useHouse } from './admin/HouseOrders';
import { OrdersList } from './admin/OrdersList';
import { OverviewInsights } from './admin/OverviewInsights';
import { PriceRiseAlert, PriceRisePanel } from './admin/PriceRise';
import { ShiftReports } from './admin/ShiftReports';
import { PinHistory } from './admin/StaffPins';
import { TableSheet } from './admin/TableSheet';
import { TableVisits } from './admin/TableVisits';
import { TillMenuAlert } from './admin/TillMenuAlert';
import { InventoryDetails } from './inventory/InventoryDetails';
import PortionEditor from './portion-editor';
import NumberKeypad from './number-keypad';
import { useOrderDrafts, draftKeyFor, draftsKey, OrderDraft } from './order-drafts';
import { RankingControl, rankItems, Ranking } from './best-sellers';
import { SearchInput } from './shared/SearchInput';
import { portionLabel, isPortionPriced, weightRate, ratePrice, PortionDetails } from '../../sale-portions.js';
type Role = 'pos' | 'waiter' | 'kitchen' | 'inventory' | 'admin';
type User = { role: Role; name?: string; staff?: { id: number; name: string; role: Role } | null; developer?: boolean; account?: AdminAccount | null };
type MenuItem = { prep_station?:string|null; pricing_mode?: 'fixed' | 'weight'; id: number; name: string; category: string; price_cents: number; available: number; sends_to_kitchen?: number; description?: string; descriptionNote?: string; descriptionSources?: { title: string; url: string }[] };
type Line = { piece_id?:number|null; prep_station?:string|null; discount_eligible_qty?:number|null; note?: string; id?: number; weight_value?: number | null; weight_unit?: 'g' | 'kg' | null; manual_price?: number; menu_item_id: number; name?: string; qty: number; unit_price_cents?: number; sends_to_kitchen?: number };
type CartEntry = Line & { name: string; unit_price_cents: number };
type Cart = Record<string, CartEntry>;
const cartPayload = (line: CartEntry) => ({ id: line.id, menuItemId: line.menu_item_id, qty: line.qty, note: line.note, discountEligibleQty:line.discount_eligible_qty, unitPriceCents: line.unit_price_cents, weightValue: line.weight_value, weightUnit: line.weight_unit, manualPrice: line.manual_price === 1, ...(line.piece_id ? { pieceId: line.piece_id } : {}) });
type Summary = { cash_cents?: number; card_cents?: number; qr_cents?: number; gross_cents: number; order_count: number; void_count: number; void_cents: number; edited_count?: number; trading_days?: number };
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
const roleName: Record<Role, string> = { pos: 'Cashier (POS)', waiter: 'Waiter', kitchen: 'Kitchen display', inventory: 'Inventory', admin: 'Admin panel' };
function NavigationArrow({ direction, label, ...props }: { direction: 'previous' | 'next'; label: string } & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return <button {...props} type="button" className="btn nav-arrow" aria-label={label} title={label}>
    <svg width="24" height="24" viewBox="0 0 24 24" fill="none" aria-hidden="true" focusable="false">
      <path d={direction === 'previous' ? 'M14.5 5.5 8 12l6.5 6.5' : 'M9.5 5.5 16 12l-6.5 6.5'} stroke="currentColor" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round"/>
    </svg>
  </button>;
}
const api = sharedApi;
function roleFromPath(): Role { const p = screenPath().slice(1); return (['pos', 'waiter', 'kitchen', 'inventory', 'admin'].includes(p) ? p : 'admin') as Role; }
function clearCachedSessions() { for (const role of ['pos', 'waiter', 'kitchen', 'inventory', 'admin']) localStorage.removeItem(storageKey(`session.${role}`)); }
function Toast({ text }: { text: string }) { return text ? <div className="toast" role="status">{text}</div> : null; }
function Logo({ large = false, mark = false }: { large?: boolean; mark?: boolean }) { return <span className={`logo${large ? ' large' : ''}${mark ? ' mark' : ''}`} aria-label={STORE_NAME} role="img" />; }
function Connection({ state, kitchen = false }: { state: string; kitchen?: boolean }) { return <><span className={`badge ${state === 'Live' ? 'live' : state === 'Offline' ? 'offline' : ''}`}>{kitchen || state !== 'Live' ? state === 'Offline' ? 'Offline · reconnecting…' : state : ''}</span>{kitchen && state === 'Offline' && <div className="offline-banner">Connection lost — new orders will not appear until it’s back</div>}</>; }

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
    {pinAllowed && !setup && <form className="pin-form" onSubmit={pinLogin}><label>{role === 'admin' ? 'Password' : 'PIN'}<input autoFocus type="text" className="masked" inputMode={role === 'admin' ? 'text' : 'numeric'} autoComplete="off" autoCapitalize="off" spellCheck={false} required placeholder={role === 'admin' ? undefined : 'Your staff code or the screen PIN'} onFocus={e => { const form = e.currentTarget.form; window.setTimeout(() => { form?.scrollIntoView({ block: 'nearest' }); form?.querySelector('.pin-open')?.scrollIntoView({ block: 'nearest' }); }, 300); }} value={secret} onChange={e => setSecret(e.target.value)} /></label><button className={`btn pin-open ${passkeyAvailable ? '' : 'primary'}`} disabled={busy}>Open</button></form>}
    <p className="status error" role="alert">{error}</p>{!window.isSecureContext && <p className="hint">Face ID and fingerprint sign-in only work on the secure HTTPS address or localhost.</p>}
  </section></main>;
}
// The waiter tablet shares the cashier's till but sees neither the day's sales nor the unpaid list.
function usePosData(station: 'cashier', cashier = true, asks?: LiveAsks, onUnprinted?: (data: any) => void) {
  // The menu this tablet saw last shows at once, also with no connection at all, until the server's own arrives.
  const [menuData, setMenuData] = useState<{ items: MenuItem[]; pending: MenuItem[]; taxRate: number; receipt: any } | null>(() => {
    try { const saved = JSON.parse(localStorage.getItem(storageKey(`menu.${station}`)) ?? 'null'); return Array.isArray(saved?.items) && Array.isArray(saved.pending) ? saved : null; } catch { return null; }
  });
  const [today, setToday] = useState<any>(null),[unpaid,setUnpaid]=useState<Order[]>([]);
  // Each list is asked for by one request at a time (see oneAtATime), and gives up on wifi that isn't getting through.
  const loadMenu = useMemo(() => oneAtATime(async () => { const data = await api<any>(`/api/menu?station=${station}`,{timeoutMs:15000}); setMenuData(data); localStorage.setItem(storageKey(`menu.${station}`), JSON.stringify(data)); }), [station]);
  const loadUnpaid = useMemo(() => oneAtATime(async () => { if(cashier)setUnpaid(await api(`/api/pos/unpaid?station=${station}`,{timeoutMs:15000})); }), [station, cashier]);
  const loadDay = useMemo(() => oneAtATime(async () => { if(!cashier)return; const data=await api(`/api/pos/today?station=${station}`,{timeoutMs:15000}); startTransition(()=>setToday(data)); }), [station, cashier]);
  const loadToday = useCallback(async () => {await Promise.all([loadDay(),loadUnpaid()]);}, [loadDay, loadUnpaid]);
  // The day's receipts grow all day and are only looked at now and then: a burst of orders fetches them once, a moment later.
  const dayTimer = useRef<number|undefined>(undefined);
  const loadDaySoon = useCallback(() => { window.clearTimeout(dayTimer.current); dayTimer.current = window.setTimeout(() => void loadDay().catch(()=>{}), 1500); }, [loadDay]);
  useEffect(() => () => window.clearTimeout(dayTimer.current), []);
  const [tables,setTables]=useState<DiningTable[]>(()=>JSON.parse(localStorage.getItem(storageKey('floorTables'))??'[]'));
  const loadTables=useMemo(()=>oneAtATime(async()=>{const rows=await api<DiningTable[]>('/api/tables',{timeoutMs:15000});setTables(rows);localStorage.setItem(storageKey('floorTables'),JSON.stringify(rows));}),[]);
  useEffect(()=>{void loadTables().catch(()=>{});},[loadTables]);
  const slipsLost = useRef(onUnprinted); slipsLost.current = onUnprinted;
  const onEvent = useCallback((event: string, data?: any) => { if(event==='slips.unprinted')slipsLost.current?.(data); if(event==='tables.updated')void loadTables().catch(()=>{}); if (event === 'menu.updated') void loadMenu().catch(()=>{}); if (event.startsWith('order.')) { void loadUnpaid().catch(()=>{}); loadDaySoon(); } }, [loadMenu, loadUnpaid, loadDaySoon, loadTables]);
  const state = useLive(onEvent, asks);
  // Back online: catch up on everything missed, including dishes that sold out or changed price meanwhile.
  const wasLive = useRef(false);
  useEffect(() => { if (state === 'Live') { void loadTables().catch(()=>{}); void loadToday().catch(()=>{}); if (wasLive.current) void loadMenu().catch(()=>{}); wasLive.current = true; } }, [state, loadTables, loadToday, loadMenu]);
  useEffect(()=>{const refresh=()=>{void loadMenu().catch(()=>{});void loadToday().catch(()=>{});};window.addEventListener('dining.business',refresh);return()=>window.removeEventListener('dining.business',refresh);},[loadMenu,loadToday]);
  useEffect(() => { void loadMenu().catch(() => {}); void loadToday().catch(() => {}); }, [loadMenu, loadToday, station]);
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
    aria-label={`${item.name}, ${pending ? 'awaiting approval' : weightRate(item) ? `${money(item.price_cents)} per 100 grams` : isPortionPriced(item) ? 'By weight, enter price' : money(item.price_cents)}. ${availabilityMode && !pending ? 'Change availability; hold for description' : pending || !item.available ? 'Show description' : 'Add to order and show description; hold to read only'}`}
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
    <span className="price">{pending ? 'Awaiting approval' : !item.available ? 'Unavailable' : availabilityMode ? 'Available' : weightRate(item) ? `${money(item.price_cents)} / 100 g` : isPortionPriced(item) ? 'By weight - Enter price' : money(item.price_cents)}</span>
  </button>
    {expanded && <div className="menu-card-description" id={`menu-description-${item.id}`} role="region" aria-label={`${item.name} description`} tabIndex={0}>
      <div className="menu-description-toolbar"><button type="button" className="menu-description-close" aria-label={`Close ${item.name} description`} onClick={() => { onClose(); card.current?.querySelector('button')?.focus({ preventScroll: true }); }}>Close <span aria-hidden="true">×</span></button></div>
      <p>{item.description}</p>
      {item.descriptionNote && <p className="menu-card-note">{item.descriptionNote}</p>}
    </div>}
  </div>;
}
// The cashier (pos) and the waiter tablets. Both take table and takeout orders onto the one till;
// only the cashier bills out, takes payment, and sees receipts and the day's sales.
function Pos({ role }: { role: 'pos' | 'waiter' }) {
  const station = 'cashier', waiter = role === 'waiter', cashier = role === 'pos';
  const hiddenVoidedKey = storageKey(`hiddenVoided.${station}.${localDay()}`);
  const { user, ready } = useSession(role); const takeover = useRef<(data:any)=>Promise<boolean>>(async()=>false), share = useRef<()=>object|null>(()=>null), unprinted = useRef<(data:any)=>void>(()=>{});
  const { menuData, today, unpaid, loadMenu, loadToday, tables,loadTables,state } = usePosData(station, cashier, { ...(waiter ? { status: () => ({ prints: false }) } : {}), takeover: d => takeover.current(d), share: () => share.current() }, d => unprinted.current(d)); const { toast, notify } = useToast();
  const [view, setView] = useState<'menu'|'receipts'|'today'|'tables'|'stock'|'requests'|'editmenu'>('tables'), [query, setQuery] = useState(''), [receiptQuery, setReceiptQuery] = useState(''), [category, setCategory] = useState('All'), [availabilityMode, setAvailabilityMode] = useState(false);
  const [cart, setCart] = useState<Cart>({}), [cash, setCash] = useState(''), [payMethod, setPayMethod] = useState<PaymentMethod>('cash'), [payRef, setPayRef] = useState(''), [editing, setEditing] = useState<Order|null>(null), [status, setStatus] = useState(''), [pendingOrders, setPendingOrders] = useState<any[]>(() => JSON.parse(localStorage.getItem(storageKey(`pending.${station}`)) ?? '[]'));
  const [table,setTable]=useState<TableChoice|null>(null),[step,setStep]=useState<'seats'|'order'|'complete'|'pay'>('seats'),[askTable,setAskTable]=useState<TableChoice|null>(null),[lockOpen,setLockOpen]=useState(false),[printAsk,setPrintAsk]=useState<any>(null);
  const [unpaidOpen,setUnpaidOpen]=useState(false);
  const [ratesOpen,setRatesOpen]=useState(false);
  const [billTable,setBillTable]=useState<DiningTable|null>(null);
  const [partyTable,setPartyTable]=useState<number|null>(null),[takeoutAsk,setTakeoutAsk]=useState(false),[takeoutBusy,setTakeoutBusy]=useState(false);
  // On the house: asked from an order at a table; it prints once an admin with that right approves it.
  const requests=useRequests(ready&&cashier),houseOrders=useHouseOrders(ready&&cashier),[houseOpen,setHouseOpen]=useState(false),[houseBusy,setHouseBusy]=useState(false),houseSend=useRef({id:'',items:''});
  const [pastDate,setPastDate]=useState(''),[pastOrders,setPastOrders]=useState<Order[]|null>(null);
  const waitingCount=requests.count+houseOrders.attention;
  const [noteLineKey,setNoteLineKey] = useState<string|null>(null);
  const [quantityLineKey, setQuantityLineKey] = useState<string|null>(null);
  const cashInput = useRef<HTMLInputElement>(null);
  const [portion, setPortion] = useState<{item: MenuItem; key?: string} | null>(null);
  const [connectOpen, setConnectOpen] = useState(false);
  const [voidOrder, setVoidOrder] = useState<Order|null>(null), [printerOpen, setPrinterOpen] = useState(false);
  const [manualDiscount,setManualDiscount]=useState<any>(null),[discountOpen,setDiscountOpen]=useState(false);
  const discountHistory=useRef<any[]>([]);
  const [lastReceipt, setLastReceipt] = useState<any>(null), [saving, setSaving] = useState(false);
  const printing = useReceiptPrinting({ready,config:menuData?.receipt,notify,onReceipt:setLastReceipt,waiter});
  takeover.current = printing.takeover; share.current = printing.share;
  const holders = usePrinterHolders();
  unprinted.current = data => { if(waiter)notify(`No till could print ${data?.table_name ?? 'the order'}’s kitchen slip. Tell the cashier.`); };
  const autoPrint = printing.autoPrint;
  const [receiptNeedsSlip,setReceiptNeedsSlip] = useState(false);
  const [detailsItemId, setDetailsItemId] = useState<number | null>(null);
  const [draftBook] = useState(() => draftsKey(waiter)), drafts = useOrderDrafts(draftBook);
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
  // Typing cash saves the draft once the typing pauses; saving on every digit made the keypad lag.
  const draftParts = useRef<unknown[]>([]);
  useEffect(() => {
    if (!ready || !activeDraft || editing || saving || checkoutRecovery) return;
    const parts = [activeDraft, cart, manualDiscount, table, completedOrder], cashOnly = parts.every((part, i) => part === draftParts.current[i]);
    draftParts.current = parts;
    if (Object.keys(cart).length || cash || manualDiscount) {
      if (!cashOnly) { drafts.save(activeDraft, snapshot()); return; }
      const timer = window.setTimeout(() => drafts.save(activeDraft, snapshot()), 300);
      return () => window.clearTimeout(timer);
    }
    else if (drafts.current.current.entries[activeDraft]?.clientId === clientId.current) drafts.remove(clientId.current);
  }, [ready, activeDraft, cart, cash, manualDiscount, table, editing, saving, checkoutRecovery, completedOrder, drafts.save, drafts.remove]);
  useEffect(() => {
    const flush = () => { if (ready && !saving && !checkoutRecovery) rememberDraft(); };
    const hidden = () => { if (document.visibilityState === 'hidden') flush(); };
    window.addEventListener('pagehide', flush); document.addEventListener('visibilitychange', hidden);
    return () => { window.removeEventListener('pagehide', flush); document.removeEventListener('visibilitychange', hidden); };
  });
  const [hiddenVoidedIds, setHiddenVoidedIds] = useState<Set<number>>(() => new Set(JSON.parse(localStorage.getItem(hiddenVoidedKey) ?? '[]')));
  useEffect(() => { try { localStorage.setItem(hiddenVoidedKey, JSON.stringify([...hiddenVoidedIds])); } catch { /* Draft storage reports write failures without closing the active order. */ } }, [hiddenVoidedIds, hiddenVoidedKey]);
  const items = useMemo(() => (menuData?.items ?? []).map(item => withMenuDescription(item, STORE)), [menuData]);
  const pendingItems = useMemo(() => (menuData?.pending ?? []).map(item => withMenuDescription(item, STORE)), [menuData]);
  const taxRate = menuData?.taxRate ?? 0;
  const categories = ['All', ...Array.from(new Set(items.concat(pendingItems).map(i => i.category)))];
  const prepOf = useMemo(() => new Map(items.map(i => [i.id, preparationStation(i)])), [items]), itemById = useMemo(() => new Map(items.map(i => [i.id, i])), [items]);
  const shownItems = items.filter(item => (query ? item.name.toLowerCase().includes(query.toLowerCase()) : category === 'Unavailable' ? !item.available : category === 'All' || item.category === category));
  const shownPending = pendingItems.filter(item => (query ? item.name.toLowerCase().includes(query.toLowerCase()) : category !== 'Unavailable' && (category === 'All' || item.category === category)));
  const shownCategories = categories.slice(1).filter(name => shownItems.some(item => item.category === name) || shownPending.some(item => item.category === name));
  // A new rate (today's prices) reaches the portions not sent yet, so the total on screen is what the server charges.
  useEffect(()=>{
    if(completedOrder)return;
    setCart(current=>{let changed=false;const next=Object.fromEntries(Object.entries(current).map(([key,line])=>{
      const item=itemById.get(line.menu_item_id),rate=item&&weightRate(item);
      if(line.id!=null||!rate||line.weight_value==null)return [key,line];
      const price=ratePrice(rate,line.weight_value,line.weight_unit??'g');if(price===line.unit_price_cents)return [key,line];
      changed=true;return [key,{...line,unit_price_cents:price}];
    }));return changed?next:current;});
  },[itemById,completedOrder,activeDraft]);
  const cartLines = Object.entries(cart).map(([key,line]) => ({...line, prep_station:line.prep_station??prepOf.get(line.menu_item_id)??preparationStation(line), key, price:line.unit_price_cents, item:itemById.get(line.menu_item_id) ?? {id:line.menu_item_id,name:line.name,category:'',price_cents:line.unit_price_cents,available:1,pricing_mode:line.weight_value != null ? 'weight' as const : 'fixed' as const}}));
  const guided=true, showSeats=guided&&!editing&&(view==='tables'||view==='menu'&&step==='seats'),showPay=guided&&!editing&&view==='menu'&&step==='pay',showComplete=guided&&!editing&&view==='menu'&&step==='complete';
  // "Change table" moves the order to the next table picked. Going back to the order instead, or anywhere else, calls that
  // off: a table picked later starts its own order, and this one stays where it is.
  useEffect(() => { if (!showSeats) setRelocating(false); }, [showSeats]);
  const sessionChanged = (draft: OrderDraft, rows = tables) => {
    if (!draft.table) return false;
    const current = rows.find(t => t.id === draft.table!.id);
    // A new takeout tab is listed only once an order is on it.
    if (!current && draft.table.takeout && !draft.session) return Date.now() - Date.parse(draft.table.seatedAt) > 172800000;
    return !current || (current.party?.seated_at ?? null) !== (draft.session ?? null) || Date.now() - Date.parse(draft.table.seatedAt) > 172800000;
  };
  const restoreDraft = (key: string, draft: OrderDraft) => {
    if (draft.submission) { setCheckoutRecovery({ key, draft }); return; }
    setCompletedOrder(draft.completedOrder??null);paymentClientId.current=draft.paymentClientId??rid();
    clientId.current = draft.clientId; sessionAt.current = draft.session ?? null;
    setActiveDraft(key); setTable(draft.table); setCart(draft.cart); setCash(draft.cash); setPayMethod('cash'); setPayRef(''); setManualDiscount(draft.discount);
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
      setActiveDraft(key); setTable(choice); setCart({}); setCash(''); setPayMethod('cash'); setPayRef(''); setManualDiscount(null); setNeedsTableReview(false);
      cartHistory.current = []; discountHistory.current = [];
    }
    setRelocating(false); setStep('order'); setView('menu'); setStatus('');
  };
  const draftSaved = !editing && !drafts.error && !!activeDraft && !!drafts.book.entries[activeDraft];
  const discardDraft = () => {
    if (!activeDraft || !confirm('Discard this unfinished order?')) return;
    if (!drafts.remove(clientId.current)) return;
    setCompletedOrder(null);setCart({}); setCash(''); setPayMethod('cash'); setPayRef(''); setManualDiscount(null); clientId.current = rid();
    cartHistory.current = []; discountHistory.current = []; setStatus('Draft discarded');
  };
  const pauseDraftForEdit = () => {
    if (!rememberDraft()) return false;
    setCompletedOrder(null);setActiveDraft(null); setTable(null); setCash(''); setPayMethod('cash'); setPayRef(''); return true;
  };
  const billOut=(t:DiningTable)=>{if(rememberDraft())setBillTable(t);};
  // A takeout tab: like a table without the table. The order goes to the kitchen now and is paid at pickup.
  async function openTakeout(e:FormEvent<HTMLFormElement>){
    e.preventDefault();if(takeoutBusy)return;const name=String(new FormData(e.currentTarget).get('name')??'').trim();setTakeoutBusy(true);
    try{const t=await api<{id:number;name:string}>('/api/takeout',{method:'POST',body:{name}});setTakeoutAsk(false);startOrder({id:t.id,name:t.name,guests:1,tag:null,seatedAt:new Date().toISOString(),takeout:true});}
    catch(err){notify((err as Error).message);}finally{setTakeoutBusy(false);}
  }
  async function askHouse(){
    if(!table||houseBusy||!cartLines.length)return;
    const items=cartLines.map(cartPayload),same=JSON.stringify([table.id,table.guests,items]);
    if(houseSend.current.items!==same)houseSend.current={id:rid(),items:same}; // a retry of the same request is never sent twice
    setHouseBusy(true);
    try{
      const r=await api<HouseOrder>('/api/house-orders',{method:'POST',body:{clientId:houseSend.current.id,items,table:{tableId:table.id,guests:table.guests}}});
      houseSend.current={id:'',items:''};if(activeDraft)clearFinishedDraft(activeDraft,clientId.current);setHouseOpen(false);setStep('seats');setView('tables');void houseOrders.load();
      setStatus(`On the house for ${r.table_name}: waiting for ${r.approvers.map(a=>a.name).join(' or ')} to approve. It prints here once one of them does.`);
    }catch(e){setHouseOpen(false);setStatus(`Not sent: ${(e as Error).message}`);notify((e as Error).message);}
    finally{setHouseBusy(false);}
  }
  // Printed on the laptop's printer by the server when there is one, or else on this till's own printer.
  async function printHouse(h:HouseOrder){
    if(printing.method==='auto'&&printing.server?.available){
      try{const r=await api<{printed:boolean}>(`/api/house-orders/${h.id}/print`,{method:'POST',body:{}});notify(r.printed?`${h.label} sent to the printer`:'The printer didn’t take it. Check it and try again.');}catch(e){notify((e as Error).message);}
      void houseOrders.load();return;
    }
    await printing.send({house:true,receipt_label:h.label,table_name:h.table_name,guests:h.guests,created_at:h.requested_at,staff_name:h.requested_by,approved_by:h.approvers.filter(a=>a.decision==='approve').map(a=>a.name),reprint:h.printed,items:h.items,total_cents:0,
      onPrinted:()=>{void api(`/api/house-orders/${h.id}/printed`,{method:'POST',body:{}}).then(()=>houseOrders.load()).catch(()=>{});}},{receipt:true,slip:false});
  }
  const houseLive=useRef<(data:any)=>void>(()=>{});
  houseLive.current=data=>{
    if(data?.answered){chime([660,880],0.25);notify(`On the house for ${data.table_name}: ${data.status}`);}
    if(data?.print&&['usb','ble','rawbt'].includes(printing.method))void api<{orders:HouseOrder[]}>('/api/house-orders').then(d=>{const h=d.orders.find(o=>o.id===data.id&&o.status==='approved'&&!o.printed);if(h)return printHouse(h);}).catch(()=>{});
  };
  useEffect(()=>{if(!cashier)return;const live=(e:Event)=>houseLive.current((e as CustomEvent).detail);window.addEventListener('house.live',live);return()=>window.removeEventListener('house.live',live);},[cashier]);
  // A table asking for its bill, or a waiter asking to move one, chimes once at the till.
  const askedIds=useRef<Set<string>|null>(null),asking=[...tables.filter(t=>t.bill_request).map(t=>`b${t.id}`),...requests.moves.map(r=>`m${r.id}`)].join();
  useEffect(()=>{if(!cashier)return;const now=new Set(asking?asking.split(','):[]);if(askedIds.current&&[...now].some(id=>!askedIds.current!.has(id)))chime([660,880],0.25);askedIds.current=now;},[asking,cashier]);
  useEffect(()=>{setPastOrders(null);if(!pastDate)return;let live=true;api<{orders:Order[]}>(`/api/pos/orders?date=${pastDate}`).then(r=>{if(live)setPastOrders(r.orders);}).catch(e=>{if(live){setPastDate('');notify((e as Error).message);}});return()=>{live=false;};},[pastDate,notify]);
  const subtotal = cartLines.reduce((n,l)=>n+l.price*l.qty,0);
  let bill={subtotal_cents:subtotal,discount_cents:0,tax_cents:Math.round(subtotal*taxRate),total_cents:subtotal+Math.round(subtotal*taxRate)},discountError='';
  try{bill=diningTotals({discount:editing?discountAfterEdit(manualDiscount,editing.items,cartLines.map(l=>({...l,unit_price_cents:l.price}))):manualDiscount,submissions:[{lines:cartLines.map(l=>({qty:l.qty,unit_price_cents:l.price,discount_eligible_qty:l.discount_eligible_qty}))}]},taxRate);}catch(e){discountError=(e as Error).message;}
  const tax=bill.tax_cents,total=bill.total_cents,paid=Math.round((Number(cash.replace(/,/g,''))||0)*100),change=paid-total,paymentReady=payMethod!=='cash'?payRef.trim().length>0:paid>=total;
  const payment={paymentMethod:payMethod,...(payMethod==='cash'?{cashTenderedCents:paid}:{paymentReference:payRef.trim()||undefined})};
  const cartHistory=useRef<Cart[]>([]);
  const setQty = (key:string, delta:number) => {if(delta>0&&cart[key]?.piece_id){notify('Each weighed piece is its own line. Add the dish again to pick another piece.');return;}cartHistory.current.push({...cart});setCart(current => {const next={...current}, line=next[key];if(!line)return current;const qty=line.qty+delta;if(qty>99)return current;if(qty>0)next[key]={...line,qty,discount_eligible_qty:line.discount_eligible_qty==null?line.discount_eligible_qty:Math.min(line.discount_eligible_qty,qty)};else delete next[key];return next;});};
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
    setCart(current=>({...current,[key]:{...old,...details,menu_item_id:portion.item.id,name:old?.name??portion.item.name,qty:details.piece_id?1:old?.qty??1,sends_to_kitchen:portion.item.sends_to_kitchen,prep_station:preparationStation(portion.item)}}));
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
  const clearFinishedDraft = (key: string, id: string) => {
    drafts.remove(id);
    if (activeDraft === key) {
      setCompletedOrder(null);setActiveDraft(null); setCart({}); setCash(''); setPayMethod('cash'); setPayRef(''); setTable(null); setManualDiscount(null);
      cartHistory.current = []; discountHistory.current = []; clientId.current = rid();
    }
    setCheckoutRecovery(null); setNeedsTableReview(false);
  };
  // Closed without an answer: the sale stays saved with its details, under a name of its own, so the next customer at that
  // table or the next takeout can be served meanwhile. Opening it asks again.
  const closeRecovery = () => {
    if (saving) return;
    if (checkoutRecovery && /^(takeout$|table-)/.test(checkoutRecovery.key)) drafts.move(checkoutRecovery.key, `unconfirmed-${checkoutRecovery.draft.clientId}`, checkoutRecovery.draft);
    setCheckoutRecovery(null); setCompletedOrder(null); setActiveDraft(null); setCart({}); setCash(''); setPayMethod('cash'); setPayRef(''); setTable(null); setManualDiscount(null); setNeedsTableReview(false);
    cartHistory.current = []; discountHistory.current = []; clientId.current = rid(); paymentClientId.current = rid();
    setStep('seats'); setView('tables'); setStatus('A sale is still waiting to be confirmed. Open it below to check it.');
  };
  const retainCompleted = (key:string,draft:OrderDraft,order:any) => {
    if(guided&&(draft.table||waiter)){
      clearFinishedDraft(key,draft.clientId);setView('tables');setStep('seats');
      setStatus(order.offline?'Order saved offline. Tell the kitchen directly until the connection returns.':draft.table?'Order sent to the kitchen and added to '+draft.table.name+' bill.':'Takeout order sent to the kitchen. The customer pays at the cashier.');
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
    // Changed since it was put aside here: what was saved then no longer fits.
    if(existing&&(existing.submission||existing.completedOrder?.version===order.version)){restoreDraft(key,{...existing,completedOrder:order});return;}
    const choice=order.table_id?{id:order.table_id,name:order.table_name,guests:order.guests??1,tag:order.customer_tag??null,seatedAt:order.seated_at}:null;
    const draft={clientId:order.client_id,table:choice,cart:Object.fromEntries(order.items.map((i:any)=>[String(i.id),i])),cash:'',discount:JSON.parse(order.discount_json??'null'),updatedAt:new Date().toISOString(),completedOrder:order,paymentClientId:rid(),session:order.seated_at};
    if(drafts.save(key,draft))restoreDraft(key,draft);
  };
  async function completeOrder(){
    if(!cartLines.length||saving||checkoutBusy.current||discountError||completedOrder)return;
    checkoutBusy.current=true;setSaving(true);
    try {
      if(table){try{const latest=await api<DiningTable[]>('/api/tables',{timeoutMs:5000});if(sessionChanged(snapshot(),latest)){setNeedsTableReview(true);return;}}catch(e){if((e as any).status)return notify((e as Error).message);}}
      const key=activeDraft??draftKeyFor(table),createdAt=new Date().toISOString();
      const order={clientId:clientId.current,station,createdAt,deferredPayment:true,discount:manualDiscount,items:cartLines.map(cartPayload),...(table?{table:{tableId:table.id,guests:table.guests,customerTag:table.tag,seatedAt:table.seatedAt}}:{})};
      const receipt={status:'open',unpaid:true,client_id:clientId.current,station,created_at:createdAt,table_name:table?.name,guests:table?.takeout?undefined:table?.guests,subtotal_cents:subtotal,discount_cents:bill.discount_cents,discount_json:JSON.stringify(manualDiscount),tax_cents:tax,total_cents:total,items:cartLines};
      const draft={...snapshot(),submission:{order,receipt}};
      if(!drafts.save(key,draft))return;
      await finishSubmission(key,draft);
    } finally {checkoutBusy.current=false;setSaving(false);}
  }
  // `again`: an earlier try may have been saved already, so only an answer about the sale itself says it wasn't.
  async function finishSubmission(key: string, savedDraft: OrderDraft, again = false) {
    const submission = savedDraft.submission!;
    checkoutBusy.current = true;
    setSaving(true); setStatus('Sending...');
    try {
      const saved = await api<Order>(submission.order.action==='settle'?'/api/pos/pay-completed':'/api/orders', { method: 'POST', body: submission.order, timeoutMs: 20000 });
      if(submission.order.deferredPayment && saved.status==='open'){retainCompleted(key,savedDraft,saved);void loadToday().catch(()=>{});void loadTables().catch(()=>{});return;}
      clearFinishedDraft(key, savedDraft.clientId); setStatus('Order #' + formatReceipt(saved) + ' saved');
      offerReceipt(saved); void loadToday().catch(()=>{}); void loadTables().catch(()=>{});
    } catch (e) {
      const err = e as Error & { status?: number; code?: string; prices?: Record<string, number>; needsCode?: boolean };
      // Without an answer, or before anyone signed in, nobody knows yet whether an earlier try was saved.
      if (!err.status || err.status >= 500 || err.status === 401) {
        setCheckoutRecovery({key,draft:savedDraft});
        setStatus('Not confirmed. Keep this draft and reconnect to check / send the order. Do not prepare it until confirmed.');
      } else if (again && (err.needsCode || err.status === 403 || err.status === 429)) {
        setCheckoutRecovery({key,draft:savedDraft});
        setStatus(`Still not confirmed: ${err.message}`);
      } else if (submission.order.action === 'settle' && (err.code === 'NOT_OPEN' || err.status === 404)) {
        // Paid or cancelled on another screen meanwhile: there is nothing left to pay, so it isn't offered again.
        clearFinishedDraft(key, savedDraft.clientId); setView('tables'); setStep('seats');
        setStatus('Not saved: this order was already paid or cancelled on another screen. Check it under Receipts before keeping or returning any money.');
        void loadToday().catch(()=>{}); void loadTables().catch(() => {});
      } else {
        const editable = { ...savedDraft }; delete editable.submission;
        // A price changed while the order was being taken: show today's prices, and the cashier agrees the new total.
        if (err.code === 'TOTAL_CHANGED' && err.prices) { editable.cash = ''; editable.cart = Object.fromEntries(Object.entries(editable.cart).map(([id, line]: [string, any]) => [id, line.manual_price === 1 || err.prices![line.menu_item_id] == null ? line : { ...line, unit_price_cents: err.prices![line.menu_item_id] }])); void loadMenu().catch(() => {}); }
        // The first version did arrive: what is left here is sent as an order of its own.
        if (err.code === 'ALREADY_SENT') { drafts.remove(savedDraft.clientId); editable.clientId = rid(); void loadToday().catch(()=>{}); void loadTables().catch(() => {}); }
        drafts.save(key, editable); setCheckoutRecovery(null); restoreDraft(key, editable);
        setStatus('Not sent: ' + err.message);
      }
    } finally { checkoutBusy.current = false; setSaving(false); }
  }
  async function completeSale() {
    if (!cartLines.length || !paymentReady || saving || checkoutBusy.current || discountError || needsTableReview) return;
    checkoutBusy.current = true; setSaving(true);
    if (table && !completedOrder) {
      let latest = tables;
      try { latest = await api<DiningTable[]>('/api/tables',{timeoutMs:5000}); }
      catch (e) { if ((e as any).status) { setStatus((e as Error).message); checkoutBusy.current = false; setSaving(false); return; } }
      if (sessionChanged(snapshot(), latest)) { setNeedsTableReview(true); setStep('order'); checkoutBusy.current = false; setSaving(false); return; }
    }
    const key = activeDraft ?? draftKeyFor(table), createdAt = new Date().toISOString();
    const order = completedOrder ? {action:'settle',createdAt,clientId:paymentClientId.current,orderClientId:completedOrder.client_id,...payment,expectedTotalCents:total,discount:manualDiscount,allocations:cartLines.map((l,index)=>({id:l.id,index,qty:l.discount_eligible_qty??l.qty}))} : { clientId: clientId.current, station, createdAt, ...payment, expectedTotalCents: total, discount: manualDiscount, items: cartLines.map(cartPayload), ...(table ? { table: { tableId: table.id, guests: table.guests, customerTag: table.tag, seatedAt: table.seatedAt } } : {}) };
    const receipt = { ordered_at:completedOrder?.ordered_at??completedOrder?.created_at,status:'paid', receipt_no: null, station, created_at: createdAt, table_name: table?.name, guests: table?.takeout ? undefined : table?.guests, subtotal_cents: subtotal, discount_cents: bill.discount_cents, discount_json: JSON.stringify(manualDiscount), tax_cents: tax, total_cents: total, payment_method: payMethod, payment_reference: payMethod==='cash' ? null : payRef.trim() || null, cash_tendered_cents: payMethod==='cash' ? paid : null, change_cents: payMethod==='cash' ? change : null, staff_name: user?.name, items: cartLines.map(l => ({ name: l.name, qty: l.qty, unit_price_cents: l.price, weight_value: l.weight_value, weight_unit: l.weight_unit, manual_price: l.manual_price, note:l.note,discount_eligible_qty:l.discount_eligible_qty, prep_station:l.prep_station, sends_to_kitchen: l.sends_to_kitchen })) };
    const savedDraft = { ...snapshot(), submission: { order, receipt } };
    if (!drafts.save(key, savedDraft)) { setStatus('Checkout paused because this device could not save the order.'); checkoutBusy.current = false; setSaving(false); return; }
    await finishSubmission(key, savedDraft);
  }
  const syncPending = useCallback(async()=>{ const saved:any[]=JSON.parse(localStorage.getItem(storageKey(`pending.${station}`))??'[]'); if(!confirm('Review legacy offline orders with the owner before sending. Continue with server stock checks?'))return; for(const order of saved) { try { const result=await api(order.action==='settle'?'/api/pos/pay-completed':'/api/orders',{method:'POST',body:order}); if(order.deferredPayment){for(const [key,draft] of Object.entries(drafts.current.current.entries))if(draft.clientId===order.clientId&&draft.completedOrder){drafts.save(key,{...draft,completedOrder:result});if(completedOrder?.client_id===order.clientId)setCompletedOrder(result);}} const remain=JSON.parse(localStorage.getItem(storageKey(`pending.${station}`))??'[]').filter((p:any)=>p.clientId!==order.clientId); localStorage.setItem(storageKey(`pending.${station}`),JSON.stringify(remain));setPendingOrders(remain); void loadToday().catch(()=>{}); } catch(error) { const err=error as Error & {status?:number};if(err.status&&err.status<500){const updated=JSON.parse(localStorage.getItem(storageKey(`pending.${station}`))??'[]').map((p:any)=>p.clientId===order.clientId?{...p,error:err.message}:p);localStorage.setItem(storageKey(`pending.${station}`),JSON.stringify(updated));setPendingOrders(updated);continue;}break; } } },[station,loadToday,completedOrder]);
  // Changing or cancelling an order, paid or not. One whose payment is still on this tablet waits for that first.
  const canChange=(o:any)=>{
    const group=o.table_id?tables.find(t=>t.id===o.table_id)?.group?.tables.map(t=>t.id)??[o.table_id]:[];
    if(o.status==='open'&&(savedPaymentTable(group)!=null||Object.values(drafts.current.current.entries).some(d=>d.submission&&d.completedOrder?.id===o.id))){notify('A payment for this order is still waiting to be confirmed. Finish that first.');return false;}
    return true;
  };
  const editOrder=(o:Order)=>{if(!canChange(o)||!pauseDraftForEdit())return;setBillTable(null);setUnpaidOpen(false);setEditing(o);setStatus('');setManualDiscount(JSON.parse(o.discount_json??'null'));cartHistory.current=[];discountHistory.current=[];setCart(Object.fromEntries(o.items.map(i=>[String(i.id??rid()),{...i,name:i.name??'',unit_price_cents:i.unit_price_cents??0}])));setView('menu');};
  const askVoid=(o:Order)=>{if(!canChange(o))return;setBillTable(null);setUnpaidOpen(false);setVoidOrder(o);};
  // An unpaid order put aside to be paid later is out of date once it was changed or cancelled.
  const dropAside=(o:any)=>{if(drafts.current.current.entries['completed-'+o.client_id])drafts.remove(o.client_id);};
  // Saved first; then what the kitchen knows of it is added to the same line, unless something newer is shown there.
  // A receipt is voided from the receipts list, where only the notice shows.
  const sayWithKitchen = (text:string, before:any, after:any, notice=false) => { (notice?notify:setStatus)(text); void printing.tellKitchen(before,after).then(told=>{if(told)notice?notify(`${text} ${told}`):setStatus(now=>now===text?`${text} ${told}`:now);}); };
  async function saveEdit() { if(!editing || !cartLines.length || discountError || saving || checkoutBusy.current)return; checkoutBusy.current=true;setSaving(true); const unpaidEdit=editing.status==='open'; try { const r=await api<any>(`/api/orders/${editing.id}`,{method:'PATCH',body:{expectedVersion:editing.version,discount:manualDiscount,items:cartLines.map(cartPayload)},timeoutMs:20000});if(unpaidEdit)dropAside(editing);sayWithKitchen(unpaidEdit?`Order #${formatReceipt(r.order)} updated · now ${money(r.order.total_cents)}, not paid yet.`:r.differenceCents>0?`Updated · Collect ${money(r.differenceCents)}.`:r.differenceCents<0?`Updated · Give back ${money(-r.differenceCents)}.`:'Receipt updated · Total unchanged.',editing,r.order);setLastReceipt((current:any)=>current?.id===r.order.id?{...r.order,reprint:current.reprint}:current);setEditing(null);setStep(unpaidEdit?'seats':'order');setView(unpaidEdit?'tables':'menu');setCart({});setManualDiscount(null);cartHistory.current=[];discountHistory.current=[];void loadToday().catch(()=>{}); }catch(e){notify((e as Error).message);}finally{checkoutBusy.current=false;setSaving(false);} }
  // Orders for a table that went out without an answer: its bill may not have them.
  const unsentFor=(t:DiningTable)=>{const ids=t.group?.tables.map(x=>x.id)??[t.id];return Object.values(drafts.book.entries).filter(d=>d.submission&&d.submission.order.action!=='settle'&&d.table&&ids.includes(d.table.id)).length;};
  async function submitVoid(e:FormEvent<HTMLFormElement>) { e.preventDefault(); if(!voidOrder||saving||checkoutBusy.current)return; const reason=String(new FormData(e.currentTarget).get('reason')??'').trim();if(!reason)return;checkoutBusy.current=true;setSaving(true);try{const gone=await api<any>(`/api/orders/${voidOrder.id}/void`,{method:'POST',body:{reason,expectedVersion:voidOrder.version},timeoutMs:20000});if(voidOrder.status==='open'){dropAside(voidOrder);sayWithKitchen(`Order #${formatReceipt(voidOrder)} cancelled. It was not paid, so there is nothing to give back.`,voidOrder,gone);}else sayWithKitchen(`Receipt #${formatReceipt(voidOrder)} voided · Return ${money(voidOrder.total_cents)}.`,voidOrder,gone,true);setLastReceipt((current:any)=>current?.id===voidOrder.id?null:current);setVoidOrder(null);void loadToday().catch(()=>{});}catch(e){notify((e as Error).message);}finally{checkoutBusy.current=false;setSaving(false);} }
  const filterReceipts=((pastDate?pastOrders:today?.orders)??[]).filter((o:Order)=>(o.status!=='voided'||!hiddenVoidedIds.has(o.id))&&(!receiptQuery||String(formatReceipt(o)).toLowerCase().includes(receiptQuery.toLowerCase())||o.items.some(i=>(i.name??'').toLowerCase().includes(receiptQuery.toLowerCase()))));
  const payArea = <div className="pay-area"><PaymentMethodPicker value={payMethod} onChange={setPayMethod} disabled={saving}/>{payMethod!=='cash'?<NonCashPayment method={payMethod} totalCents={total} reference={payRef} onReference={setPayRef} disabled={saving}/>:<><div className="tender"><div className="cash-label"><label htmlFor="cash-received">Cash received</label></div><button className="link" onClick={()=>setCash('')}>Reset</button><input id="cash-received" ref={cashInput} aria-label="Cash received" inputMode="none" enterKeyHint="done" autoComplete="off" placeholder="0.00" value={cash} onChange={e=>{if(/^\d*(\.\d{0,2})?$/.test(e.target.value))setCash(e.target.value);}}/></div><NumberKeypad label="Cash keypad" value={cash} onChange={setCash} disabled={saving}/><div className="quick-cash">{[1000,500,200,100,50,20,10,5,1].map(d=><button className="cash-btn" key={d} onClick={()=>setCash(v=>String((Math.round((Number(v)||0)*100)+d*100)/100))}>₱{d.toLocaleString('en-PH')}</button>)}<button className="cash-btn exact" onClick={()=>setCash((total/100).toFixed(2))}>Exact</button></div><div className="change-row"><span>{paid&&change<0?'Still needed':'Change'}</span><strong className={paid&&change<0?'short':''}>{paid?money(Math.abs(change)):'—'}</strong></div></>}<button className="btn primary big" disabled={!cartLines.length||!paymentReady||saving||!!discountError||needsTableReview} onClick={()=>void completeSale()}>Complete sale</button></div>;
  // A table paid: its orders' drafts are finished and the floor and day refresh.
  const tablePaid = (result:any) => {const ids=new Set(result.receipts.map((o:any)=>o.id));for(const [key,draft] of Object.entries(drafts.current.current.entries))if(draft.completedOrder&&ids.has(draft.completedOrder.id))clearFinishedDraft(key,draft.clientId);void loadTables().catch(()=>{});void loadToday().catch(()=>{});};
  // Table payments taken without a connection send by themselves once the till is back online.
  useOfflineTablePayments(state==='Live'&&cashier,(info,result)=>{tablePaid(result);notify(`Payment taken offline for ${info.tableName} is saved · receipt ${result.receipts.map(formatReceipt).join(' / ')}`);},info=>notify(`${info.tableName}: the payment taken offline was not accepted. Open the table to review it.`));
  // The menu cards are drawn again only when what they show changes, not on every key typed anywhere on the till.
  const menuActions=useRef({add:addItem,availability:(_:MenuItem)=>{}});
  menuActions.current={add:addItem,availability:item=>void addAvailable(item,!item.available)};
  const menuShown=view==='menu'&&!showSeats&&!showPay&&!showComplete;
  const addToOrder=useCallback((item:MenuItem)=>menuActions.current.add(item),[]),changeAvailability=useCallback((item:MenuItem)=>menuActions.current.availability(item),[]),closeDetails=useCallback(()=>setDetailsItemId(null),[]);
  const menuSections=useMemo(()=>shownCategories.map(name=>({name,groups:groupMenu(shownItems.filter(item=>item.category===name))})),[items,pendingItems,query,category]);
  const inOrder=useMemo(()=>{const n=new Map<number,number>();for(const l of Object.values(cart))n.set(l.menu_item_id,(n.get(l.menu_item_id)??0)+l.qty);return n;},[cart]);
  const menuGrid=useMemo(()=>menuShown&&<>
          {menuSections.map(({name,groups})=><React.Fragment key={name}>
            <div className="menu-category-heading"><h2>{name}</h2>{name==='Whiskey'&&<span>30 ml per shot (approximately 1 oz)</span>}</div>
            {groups.map(group=><MenuGroupCard key={group.key} group={group} counts={group.items.map(({item})=>inOrder.get(item.id)??0).join()} availabilityMode={availabilityMode} expanded={group.items.some(({item})=>detailsItemId===item.id)} onAvailability={changeAvailability} onDetails={setDetailsItemId} onClose={closeDetails} onAdd={addToOrder}/>)}
            {shownPending.filter(item=>item.category===name).map(item=><MenuItemCard key={`pending-${item.id}`} item={item} pending availabilityMode={availabilityMode} expanded={detailsItemId===item.id} onAvailability={()=>{}} onDetails={()=>setDetailsItemId(item.id)} onClose={()=>setDetailsItemId(null)} onAdd={()=>{}}/>)}
          </React.Fragment>)}
          {!menuSections.length&&<p className="empty grid-empty">No items match your search.</p>}
  </>,[menuShown,menuSections,inOrder,availabilityMode,detailsItemId]);
  if(!ready)return <div className="loading">Opening till…</div>;
  return <div className="pos-shell" data-view={showSeats?'seats':showPay||showComplete?'pay':view}>
    <ReadyAlerts station={station} screen={role}/><section className="pos-main" inert={saving}><header className="pos-head"><Logo mark />{waiter&&<span className="station-name">Waiter</span>}<nav className="views"><button className={`view-tab ${view==='tables'?'active':''}`} onClick={()=>setView('tables')}>Tables</button>{(cashier?['menu','receipts','today'] as const:['menu'] as const).map(v=><button className={`view-tab ${view===v?'active':''}`} onClick={()=>{setView(v);if(v!=='menu')void loadToday().catch(()=>{});}} key={v}>{v==='today'?'Today':v[0].toUpperCase()+v.slice(1)}</button>)}{cashier&&(waitingCount>0||view==='requests')&&<button className={`view-tab ${view==='requests'?'active':''}`} onClick={()=>{if(rememberDraft())setView('requests');}}>Requests{waitingCount>0&&<span className="tab-count">{waitingCount}</span>}</button>}{view==='stock'&&<button className="view-tab active">Stock</button>}{view==='editmenu'&&<button className="view-tab active">Edit menu</button>}</nav><div className="head-right">{cashier&&tables.filter(t=>t.party&&t.bill_request).map(t=><span className="bill-request-chip" key={t.id}><button type="button" className="btn small" aria-label={`${t.name} asks for the bill, paying by ${PAYMENT_METHODS[t.bill_request!.method]}. Bill out`} onClick={()=>billOut(t)}>🧾 {t.name} · {PAYMENT_METHODS[t.bill_request!.method]}</button><button type="button" className="bill-request-x" aria-label={`Dismiss ${t.name} bill request`} onClick={()=>void api(`/api/tables/${t.id}/bill-request/dismiss`,{method:'POST',body:{}}).then(()=>loadTables()).catch(e=>notify((e as Error).message))}>×</button></span>)}<StaffMessages/>{view==='menu'&&lastReceipt&&!lastReceipt.house&&lastReceipt.status!=='voided'&&<button className="btn small" onClick={()=>printReceipt(lastReceipt,true)}>{lastReceipt.status==='open'?'Print order copy #':'Print order #'}{formatReceipt(lastReceipt)}</button>}<PrinterDots holders={holders} onOpen={()=>setPrinterOpen(true)}/><Connection state={state}/><span className="who">{user?.name}</span><MoreMenu items={[...(cashier?[{label:'Today’s prices per 100 g',onClick:()=>setRatesOpen(true)},{label:'Stock (staff code)',onClick:()=>{if(rememberDraft())setView('stock');}},{label:'Edit menu (staff code)',onClick:()=>{if(rememberDraft())setView('editmenu');}},{label:'Requests & on the house',onClick:()=>{if(rememberDraft())setView('requests');}}]:[]),{label:'General terminal',onClick:()=>{location.href=storeUrl('/terminal');}},{label:'Connect devices',onClick:()=>setConnectOpen(true)},{label:'Printer',onClick:()=>setPrinterOpen(true)},{label:user?.name?'Switch':'Log out',onClick:()=>void logout(),danger:true}]}/></div></header><PrinterStrip holders={holders} here={printing.holds} onOpen={()=>setPrinterOpen(true)}/>
      {drafts.error && <div className="draft-banner draft-error" role="alert">{drafts.error}</div>}
      {!editing && Object.keys(drafts.book.entries).length > 0 && (!activeDraft || showSeats) && <div className="draft-banner"><strong>Resume unfinished order</strong><div className="draft-actions">{Object.entries(drafts.book.entries).sort(([a], [b]) => a === drafts.book.active ? -1 : b === drafts.book.active ? 1 : a.localeCompare(b)).map(([key, draft]) => <button key={key} className="btn small" onClick={() => { if (rememberDraft()) restoreDraft(key, draft); }}>{draft.table?.name ?? 'Takeout'} - {Object.values(draft.cart).reduce((n: number, l: any) => n + l.qty, 0)} items</button>)}{draftSaved&&<button type="button" className="link" disabled={!!completedOrder} onClick={discardDraft}>Discard draft</button>}</div></div>}
      {needsTableReview && <div className="draft-banner draft-error" role="alert">This table's seating has changed. Select the destination again before payment.<button className="btn small" onClick={() => { setRelocating(true); setStep('seats'); setView('tables'); }}>Select destination table</button></div>}
      {guided&&!editing&&(view==='tables'||view==='menu')&&<nav className="flow-steps" aria-label="Order steps">{([[1,'Table'],[2,'Order'],[3,table||waiter?'Send':'Pay & print']] as const).map(([n,label])=><button key={n} className={(showSeats?1:showPay||showComplete?3:2)===n?'current':''} aria-current={(showSeats?1:showPay||showComplete?3:2)===n?'step':undefined} disabled={n===3&&!cartLines.length||n===2&&!!completedOrder} onClick={()=>{if(n===3&&!completedOrder){setLockOpen(true);return;}setStep(n===1?'seats':n===2?'order':(table||waiter)&&!completedOrder?'complete':'pay');setView(n===1?'tables':'menu');}}><span className="step-num">{n}</span>{label}</button>)}</nav>}
      {showSeats&&<div className="view seats-view"><div className="seats-head"><div><h1>Where are the customers sitting?</h1><p className="hint">{tables.filter(t=>t.party&&t.kind!=='takeout').length} of {tables.filter(t=>t.kind!=='takeout').length} tables occupied. {waiter?'Tap a table to start or add an order. The cashier bills tables out.':'Tap a table to start or bill out.'}</p></div><div className="seats-actions">{cashier&&unpaid.length>0&&<button className="btn big" onClick={()=>setUnpaidOpen(true)}>Unpaid orders ({unpaid.length})</button>}<button className="btn big" onClick={()=>setTakeoutAsk(true)} title="Goes to the kitchen now, paid at pickup">Takeout tab</button><button className="btn big" onClick={()=>startOrder(null)}>Takeout · no table</button></div></div>{status&&<p className="status" role="status">{status}</p>}{pendingOrders.length>0&&<p className="status warn">{pendingOrders.length} sale(s) saved on this device — {pendingOrders.some(o=>o.error)?'needs owner review':'sending automatically when online'}.</p>}<div className="saved-table-payments">{tables.filter(t=>cashier&&hasSavedTablePayment(t.id)).map(t=><button type="button" className="btn" key={t.id} onClick={()=>billOut(t)}>Check saved payment for {t.name}</button>)}{cashier&&offlineTablePayments().filter(p=>p.error&&tables.length>0&&!tables.some(t=>t.id===p.tableId)).map(p=><button type="button" className="btn" key={p.tableId} onClick={()=>{if(!confirm(`${p.tableName}: ${money(p.totalCents)} was taken here without a connection at ${time(p.paidAt)}, but not accepted: ${p.error}\n\nThe tab is already closed. Check today's receipts and the drawer with the owner. Remove this note?`))return;forgetTablePayment(p.tableId);void loadTables().catch(()=>{});}}>Review refused payment · {p.tableName}</button>)}</div><TablesBoard tables={tables} chosenId={table?.id} quickSeat canBillOut={cashier} draftIds={Object.values(drafts.book.entries).flatMap(d=>d.table?[d.table.id]:[])} onChoose={setAskTable} onBillOut={t=>{if(cashier)billOut(t);}} onPay={cashier?id=>{const order=unpaid.find(o=>o.id===id);if(order)openUnpaid(order);}:undefined}/>{!tables.some(t=>t.kind!=='takeout')&&<p className="hint">Add your tables in Admin → Tables & menu.</p>}</div>}
      {showComplete&&<OrderCompletion canPay={cashier} tableName={table?.name??'Takeout'} lines={cartLines} total={total} completed={completedOrder} saving={saving} error={discountError} notice={/^(Not |Still not )/.test(status)?status:''} onEdit={()=>setStep('order')} onComplete={()=>void completeOrder()} onPrint={()=>printReceipt({...completedOrder,unpaid:true},true)} onPay={()=>setStep('pay')} onTables={()=>{if(rememberDraft()){setView('tables');setStep('seats');}}}/>}
      {showPay&&<div className="view pay-view"><section className="pay-summary">{!drafts.error && activeDraft && drafts.book.entries[activeDraft] && <p className="hint draft-saved">Saved on this device</p>}<h1>Payment · {table?.name??'Takeout'}</h1><ul className="summary-lines">{cartLines.map(l=><li key={l.key}><span>{l.qty} × {portionLabel(l)}{l.note&&<small className="item-preparation-note">Note: {l.note}</small>}{manualDiscount?.kind==='shared'&&l.discount_eligible_qty===0&&<small className="item-preparation-note">Full price - excluded from shared discount</small>}</span><strong>{money(l.price*l.qty)}</strong></li>)}</ul><dl className="totals">{manualDiscount&&<><dt>Subtotal</dt><dd>{money(subtotal)}</dd><dt>Discount {manualDiscount.label}</dt><dd>−{money(bill.discount_cents)}</dd></>}{!!taxRate&&<><dt>Tax</dt><dd>{money(tax)}</dd></>}</dl>{manualDiscount&&<p>{manualDiscount.reason}</p>}<div className="pay-total"><span>Total</span><strong>{money(total)}</strong></div><div className="sheet-actions"><button className="btn" onClick={()=>setStep(completedOrder?'complete':'order')}>Back to order</button><button className="btn" onClick={()=>setDiscountOpen(true)}>Discount</button></div></section><section className="panel pay-panel">{payArea}<p className="status" role="status">{status}</p></section></div>}
      {guided&&!editing&&view==='menu'&&!showSeats&&!showPay&&!showComplete&&<div className="order-for"><strong>{table?.name??'Takeout'}</strong>{table&&!table.takeout&&<><span className="qty guests"><button aria-label="One fewer guest" onClick={()=>setTable({...table,guests:Math.max(1,table.guests-1)})}>−</button><span>{table.guests} guests</span><button aria-label="One more guest" onClick={()=>setTable({...table,guests:Math.min(50,table.guests+1)})}>+</button></span>{(['vip','repeat'] as const).map(tag=><button key={tag} aria-label={tagName(tag)} aria-pressed={table.tag===tag} className={`chip ${table.tag===tag?'active':''}`} onClick={()=>setTable({...table,tag:table.tag===tag?null:tag})}>{tag==='repeat'?<>Repeat<span className="roomy">&nbsp;customer</span></>:tagName(tag)}</button>)}</>}<button className="btn small" onClick={()=>{if(!rememberDraft())return;setRelocating(true);setStep('seats');setView('tables');}}>Change table</button></div>}
      {view==='menu'&&!showSeats&&!showPay&&!showComplete&&<div className="view menu-layout">
        <aside className="menu-sidebar"><h2>Categories</h2><nav className="categories" aria-label="Menu categories">{[...categories,...(items.some(i=>!i.available)?['Unavailable']:[])].map(c=><button key={c} className={`chip ${category===c?'active':''}`} aria-pressed={category===c} onClick={()=>{setCategory(c);setQuery('');}}>{c}</button>)}</nav></aside>
        <div className="menu-content">
        <div className="tools"><div className="menu-search"><SearchInput className="search" type="search" enterKeyHint="done" aria-label="Search the menu" placeholder="Search the menu" value={query} onSearch={setQuery}/>{query&&<button type="button" className="btn small" aria-label="Clear menu search" onClick={()=>{setQuery('');dismissKeyboard();}}>Clear</button>}</div><button className={`btn small ${availabilityMode?'primary':''}`} onClick={()=>setAvailabilityMode(!availabilityMode)}>{availabilityMode?'Done':'Availability'}</button></div>
        <p className={`avail-hint ${availabilityMode?'availability-instructions':''}`}>{availabilityMode ? 'Tap an item to change availability. Hold an item to view its description.' : 'Tap an item or serving size to add it. Weight / price opens the portion editor. Tap i for details.'}</p>
        <div className="menu-grid">
          {menuGrid}
        </div>
        </div>
      </div>}
      {view==='receipts'&&<div className="view"><div className="tools"><SearchInput className="search" type="search" placeholder="Find a receipt number or item" value={receiptQuery} onSearch={setReceiptQuery}/><label className="orders-day">Day<input type="date" aria-label="Receipts day" max={todayDate()} value={pastDate||todayDate()} onChange={e=>setPastDate(e.target.value&&e.target.value<todayDate()?e.target.value:'')}/></label>{pastDate&&<><button className="btn small" onClick={()=>setPastDate('')}>Back to today</button><span className="hint">Earlier receipts can be reprinted, not changed.</span></>}</div><div className="receipt-list">{filterReceipts.map((o:Order)=><article className={`receipt-card ${o.status==='voided'?'voided':''}`} key={o.id}><div className="rc-head"><strong>#{formatReceipt(o)}</strong><span className="rc-time">{time(o.created_at)}</span>{o.status==='voided'&&<span className="pill void">Voided</span>}{o.edit_count>0&&<span className="pill">Edited ×{o.edit_count}</span>}<span className="rc-total">{money(o.total_cents)}</span>{o.status==='voided'&&<button className="rc-dismiss" type="button" title="Hide this voided receipt" aria-label={`Hide voided receipt #${formatReceipt(o)}`} onClick={()=>setHiddenVoidedIds(current=>new Set(current).add(o.id))}>×</button>}</div><div>{o.items.map(i=>`${i.qty}× ${portionLabel(i)}`).join(' · ')}</div><div className="rc-foot"><span className="rc-meta">{o.status==='voided'?`Voided ${time(o.voided_at)} · ${o.void_reason}`:paymentSummary(o)}</span><button className="btn small" onClick={()=>printReceipt(o,true)}>Print</button>{o.status!=='voided'&&!pastDate&&<><button className="btn small" onClick={()=>editOrder(o)}>Edit</button><button className="btn small danger-outline" onClick={()=>askVoid(o)}>Void</button></>}</div></article>)}{!filterReceipts.length&&<p className="empty">{pastDate?pastOrders?'No receipts to show for that day':'Loading…':today?.orders?.length?'No receipts to show':'No receipts yet today'}</p>}</div></div>}
      {view==='stock'&&cashier&&<CashierStock/>}
      {view==='editmenu'&&cashier&&<TillMenu notify={notify}/>}
      {view==='requests'&&cashier&&<div className="view"><HouseRequests house={houseOrders} notify={notify} onPrint={o=>void printHouse(o)}/><RequestsView requests={requests} notify={notify} onChanged={()=>{void loadTables().catch(()=>{});void loadToday().catch(()=>{});}}/></div>}
      {view==='today'&&<div className="today"><ShiftsPanel notify={notify}/><h2 className="day-section">Whole day</h2><div className="tiles">{today&&<><Metric label="Sales today" value={money(today.summary.gross_cents)}/><Metric label="Receipts" value={today.summary.order_count}/><Metric label="Average sale" value={today.summary.order_count?money(Math.round(today.summary.gross_cents/today.summary.order_count)):'—'}/><Metric label="Voided" value={`${today.summary.void_count} · ${money(today.summary.void_cents)}`}/></>}</div><PaymentTotals summary={today?.summary}/><Panel title="Sold today"><Table headers={['Item','Qty','Sales']}>{(today?.topItems??[]).map((i:any)=><tr key={i.name}><td>{i.name}</td><td className="num">{i.qty}</td><td className="num">{money(i.revenue_cents)}</td></tr>)}</Table></Panel></div>}
    </section>
    {view==='menu'&&!showSeats&&!showPay&&<aside className="pos-cart" inert={saving}><div className="cart-head"><button className="link" disabled={!cartHistory.current.length} onClick={()=>{const previous=cartHistory.current.pop();if(previous)setCart(previous);}}>Undo</button><h2>{editing?`Editing #${formatReceipt(editing)}`:'Order'}{draftSaved&&<small>Saved on this device</small>}</h2>{!editing&&<button className="link" onClick={()=>{cartHistory.current.push({...cart});setCart({});setCash(''); setPayMethod('cash'); setPayRef('');}}>Clear</button>}</div>{editing&&<p className="edit-banner">Was {money(editing.total_cents)} · {editing.status==='open'?`${editing.table_name??'Takeout'} · not paid yet`:`paid ${time(editing.created_at)}`}</p>}<ul className="cart-lines">{cartLines.map(l=><li className="cart-line" key={l.key}><span className="line-name">{portionLabel(l)}{l.manual_price===1&&<small className="portion-note">Manual price per portion</small>}{l.note&&<small className="item-preparation-note">Note: {l.note}</small>}{manualDiscount?.kind==='shared'&&l.discount_eligible_qty===0&&<small className="item-preparation-note">Full price - excluded from shared discount</small>}</span><span className="line-total">{money(l.price*l.qty)}</span><span className="qty"><button onClick={()=>setQty(l.key,-1)}>−</button><button type="button" className="qty-value" aria-label={`Set quantity for ${portionLabel(l)}`} onClick={()=>setQuantityLineKey(l.key)}><span>{l.qty}</span></button><button disabled={l.qty>=99} onClick={()=>setQty(l.key,1)}>+</button></span><button type="button" className="link item-note-edit" aria-label={`${l.note?'Edit':'Add'} note for ${portionLabel(l)}`} onClick={()=>setNoteLineKey(l.key)}>{l.note?'Edit note':'Add note'}</button>{isPortionPriced(l.item)&&<button className="link portion-edit" onClick={()=>setPortion({item:l.item,key:l.key})}>Weight / price</button>}</li>)}{!cartLines.length&&<li className="cart-empty"><Logo mark/>No items yet</li>}</ul><div className="cart-foot"><dl className="totals"><dt hidden={!taxRate&&!manualDiscount}>Subtotal</dt><dd hidden={!taxRate&&!manualDiscount}>{money(subtotal)}</dd><dt hidden={!taxRate}>Tax</dt><dd hidden={!taxRate}>{money(tax)}</dd>{manualDiscount&&<><dt>Discount {manualDiscount.label}</dt><dd>−{money(bill.discount_cents)}</dd></>}<dt className="grand">Total</dt><dd className="grand">{money(total)}</dd></dl><div className="dining-actions">{cashier&&<><button className="btn small" onClick={()=>setDiscountOpen(true)}>Discount</button>{discountHistory.current.length>0&&<button className="btn small" onClick={()=>setManualDiscount(discountHistory.current.pop()??null)}>Undo discount</button>}{!editing&&table&&!table.takeout&&!completedOrder&&<button className="btn small house-order-btn" disabled={!cartLines.length} onClick={()=>{void houseOrders.load();setHouseOpen(true);}}>On the house</button>}</>}{draftSaved&&<button type="button" className="btn small" disabled={!!completedOrder} onClick={discardDraft}>Discard draft</button>}{manualDiscount&&<small>{manualDiscount.reason}</small>}{discountError&&<p className="dining-error">{discountError}</p>}</div>{!editing?(guided?<button className="btn primary big" disabled={!cartLines.length||!!discountError} onClick={()=>setLockOpen(true)}>{table||waiter?'Next: Send order':'Next: Pay & print'}</button>:payArea):<div className="pay-area"><div className="change-row"><span>Difference</span><strong>{money(Math.abs(total-editing.total_cents))}</strong></div><div className="edit-buttons"><button className="btn" onClick={()=>{if(editing.status==='open'){setStep('seats');setView('tables');}setEditing(null);setCart({});setManualDiscount(null);cartHistory.current=[];discountHistory.current=[];}}>Cancel</button><button className="btn primary" onClick={()=>void saveEdit()} disabled={saving||!cartLines.length||!!discountError}>{saving?'Saving…':'Save changes'}</button></div></div>}<p className="status" role="status">{status}</p>{pendingOrders.length>0&&<p className="status warn">{pendingOrders.filter(o=>!o.error).length>0?`${pendingOrders.filter(o=>!o.error).length} sale(s) saved on this device — awaiting review on the Tables screen.`:`${pendingOrders.length} sale(s) were rejected by the server (${pendingOrders[0]?.error}). Tell the owner.`}</p>}</div></aside>}
    {draftConflict !== undefined && <Dialog title="Table already has an unfinished order" onClose={() => setDraftConflict(undefined)}><p>Your current order remains saved. Resume the destination's order or cancel the move.</p><div className="sheet-actions"><button className="btn" onClick={() => setDraftConflict(undefined)}>Cancel</button><button className="btn primary" onClick={() => { const key = draftKeyFor(draftConflict); const draft = drafts.current.current.entries[key]; setDraftConflict(undefined); if (draft) restoreDraft(key, draft); }}>Resume existing</button></div></Dialog>}
    {checkoutRecovery && <Dialog title="Checkout awaiting confirmation" onClose={closeRecovery}><p>This sale may already have reached the server. Finish using its saved details to avoid charging twice.</p><p>{status}</p><div className="sheet-actions"><button className="btn big" disabled={saving} onClick={closeRecovery}>Set aside, serve the next customer</button><button className="btn primary big" disabled={saving} onClick={() => void finishSubmission(checkoutRecovery.key, checkoutRecovery.draft, true)}>Check and finish checkout</button></div></Dialog>}
    {askTable&&(()=>{const party=tables.find(t=>t.id===askTable.id)?.party;return party
      ?<Dialog title={`Add on to ${askTable.name}?`} onClose={()=>setAskTable(null)}><p>{askTable.name} already has an order. Bill so far: <strong>{money(party.total_cents)}</strong>.</p><p>New items go on the same bill and reach the kitchen as a new ticket.</p>{!askTable.takeout&&<button type="button" className="link" onClick={()=>{setPartyTable(askTable.id);setAskTable(null);}}>Move or join tables</button>}<div className="sheet-actions"><button className="btn" onClick={()=>setAskTable(null)}>No</button><button className="btn primary" onClick={()=>{startOrder(askTable);setAskTable(null);}}>Yes, add on to {askTable.name}</button></div>{waiter&&(()=>{const request=tables.find(t=>t.id===askTable.id)?.bill_request;return <div className="request-bill"><h3>Guests asking for the bill?</h3><p className="hint">{request?`Bill already requested (${PAYMENT_METHODS[request.method]}) at ${time(request.at)}. Tap again to change how they pay.`:'Tell the cashier how they will pay. The cashier bills the table out.'}</p><div className="request-bill-methods" role="group" aria-label="Request the bill">{(Object.keys(PAYMENT_METHODS) as (keyof typeof PAYMENT_METHODS)[]).map(m=><button type="button" key={m} className="btn" onClick={()=>{const t=askTable;void api(`/api/tables/${t.id}/request-bill`,{method:'POST',body:{paymentMethod:m}}).then(()=>{setAskTable(null);setStatus(`Bill requested for ${t.name} · ${PAYMENT_METHODS[m]}. The cashier has been told.`);void loadTables().catch(()=>{});}).catch(e=>notify((e as Error).message));}}>Request bill · {PAYMENT_METHODS[m]}</button>)}</div></div>;})()}</Dialog>
      :<Dialog title={`Select ${askTable.name}?`} onClose={()=>setAskTable(null)}><p>Start an order for {askTable.name}?</p><div className="sheet-actions"><button className="btn" onClick={()=>setAskTable(null)}>No</button><button className="btn primary" onClick={()=>{startOrder(askTable);setAskTable(null);}}>Yes, {askTable.name}</button></div></Dialog>;})()}
    {lockOpen&&cartLines.length>0&&<Dialog title="Are you sure you want to lock this in?" onClose={()=>{if(!saving)setLockOpen(false);}}><p className="hint">{table?table.takeout?table.name:`${table.name} · ${table.guests} guest${table.guests===1?'':'s'}`:'Takeout'} · check the order with the customer. You can still change it here.{table?.takeout?' It goes to the kitchen; they pay when they pick it up.':table?' It goes to the kitchen and onto the table’s bill; they pay at bill out.':waiter?' It goes to the kitchen; the customer pays at the cashier.':''}</p><ul className="lock-lines">{cartLines.map(l=><li key={l.key}><span>{portionLabel(l)}{l.note&&<small className="item-preparation-note">Note: {l.note}</small>}</span><span className="qty"><button type="button" aria-label={`One less ${portionLabel(l)}`} disabled={saving} onClick={()=>setQty(l.key,-1)}>−</button><span>{l.qty}</span><button type="button" aria-label={`One more ${portionLabel(l)}`} disabled={saving||l.qty>=99} onClick={()=>setQty(l.key,1)}>+</button></span><span className="num">{money(l.price*l.qty)}</span></li>)}</ul><dl className="totals">{manualDiscount&&<><dt>Discount {manualDiscount.label}</dt><dd>−{money(bill.discount_cents)}</dd></>}<dt className="grand">Total</dt><dd className="grand">{money(total)}</dd></dl>{discountError&&<p className="status error" role="alert">{discountError}</p>}<div className="sheet-actions"><button className="btn big" disabled={saving} onClick={()=>setLockOpen(false)}>Edit order</button><button className="btn primary big" disabled={saving||!!discountError} onClick={()=>{if(checkoutBusy.current)return;if(table||waiter)void completeOrder().finally(()=>setLockOpen(false));else{setStep('pay');setLockOpen(false);}}}>{table?`Yes, send to ${table.name}`:waiter?'Yes, send takeout order':'Yes, lock it in'}</button></div></Dialog>}
    {printAsk&&<Dialog title={printAsk.status==='open'?'Print cashier order copy?':'Print receipt?'} onClose={()=>{printReceipt(printAsk,false,false);setPrintAsk(null);}}><p>{printAsk.status==='open'?'UNPAID ORDER COPY':'Receipt'} #{formatReceipt(printAsk)??'(saved offline)'} · Total {money(printAsk.total_cents)} · Change {money(printAsk.change_cents??0)}</p><p className="hint">{receiptNeedsSlip?'Preparation tickets will print too. Take each to its marked station.':''}</p><div className="sheet-actions"><button className="btn" onClick={()=>{printReceipt(printAsk,false,false);setPrintAsk(null);}}>No</button><button className="btn primary" onClick={()=>{printReceipt(printAsk);setPrintAsk(null);}}>Yes, print</button></div></Dialog>}
    <Toast text={toast}/>
    {noteLineKey&&cart[noteLineKey]&&<ItemNoteEditor name={portionLabel(cart[noteLineKey])} qty={cart[noteLineKey].qty} initial={cart[noteLineKey].note} onClose={()=>setNoteLineKey(null)} onSave={(note,one)=>{cartHistory.current.push({...cart});setCart(current=>{const line=current[noteLineKey];if(!line)return current;if(one&&line.qty>1){const eligible=line.discount_eligible_qty,left=eligible==null?eligible:Math.min(eligible,line.qty-1);return {...current,[noteLineKey]:{...line,qty:line.qty-1,discount_eligible_qty:left},[rid()]:{...line,id:undefined,qty:1,discount_eligible_qty:eligible==null?eligible:eligible-left!,note}};}return {...current,[noteLineKey]:{...line,note}};});setNoteLineKey(null);}}/>}
    {cashier&&ready&&<DayRates open={ratesOpen} onOpen={()=>setRatesOpen(true)} onClose={()=>setRatesOpen(false)} notify={notify} onSaved={()=>void loadMenu().catch(()=>{})}/>}
    {portion&&<Dialog title="Weight / price" onClose={()=>setPortion(null)}><PortionEditor item={portion.item} initial={portion.key?cart[portion.key]:undefined} saved={!!portion.key&&cart[portion.key]?.id!=null} taken={cartLines.flatMap(l=>l.piece_id?[l.piece_id]:[])} onSave={savePortion} onClose={()=>setPortion(null)}/></Dialog>}
    {connectOpen&&<ConnectScreens onClose={()=>setConnectOpen(false)} loadAddress={()=>api<{lanUrl:string|null}>('/api/connect-info')}/>}
    {voidOrder&&<Dialog title={`${voidOrder.status==='open'?'Cancel order':'Void receipt'} #${formatReceipt(voidOrder)}`} onClose={()=>{if(!saving)setVoidOrder(null);}}><form onSubmit={submitVoid}><p className="hint">{voidOrder.status==='open'?`${voidOrder.table_name??'Takeout'} · ${money(voidOrder.total_cents)} · Nobody has paid it, so there is nothing to give back. It comes off the bill. If the kitchen’s screen is off, a slip for the kitchen prints here.`:`${money(voidOrder.total_cents)} · This receipt stays on record but no longer counts as a sale.`}</p><div className="reason-chips">{['Customer changed their mind','Wrong order rung up','Duplicate sale'].map(r=><button type="button" className="chip" key={r} onClick={e=>{const input=(e.currentTarget.form?.elements.namedItem('reason') as HTMLInputElement);if(input)input.value=r;}}>{r}</button>)}</div><label>Reason<input name="reason" required maxLength={200}/></label><div className="sheet-actions"><button type="button" className="btn ghost" disabled={saving} onClick={()=>setVoidOrder(null)}>{voidOrder.status==='open'?'Keep order':'Keep receipt'}</button><button className="btn danger" disabled={saving}>{saving?'Saving…':voidOrder.status==='open'?'Cancel order':'Void receipt'}</button></div></form></Dialog>}
    {quantityLineKey&&cart[quantityLineKey]&&<QuantityEditor name={portionLabel(cart[quantityLineKey])} qty={cart[quantityLineKey].qty} onClose={()=>setQuantityLineKey(null)} onSave={qty=>{setQty(quantityLineKey,qty-cart[quantityLineKey].qty);setQuantityLineKey(null);}}/>}
    {discountOpen&&<Dialog title="Discount" onClose={()=>setDiscountOpen(false)}><DiscountEditor discount={discountGiven(manualDiscount)} lines={cartLines} guests={table?.guests??1} onEligibleChange={quantities=>setCart(current=>Object.fromEntries(Object.entries(current).map(([key,line],n)=>[key,{...line,discount_eligible_qty:quantities[n]}])))} onSave={discount=>{discountHistory.current.push(manualDiscount);setManualDiscount(discount);setDiscountOpen(false);}} onClose={()=>setDiscountOpen(false)}/></Dialog>}
    {printerOpen&&<ReceiptPrinterSettings printing={printing} holders={holders} station={station} onClose={()=>setPrinterOpen(false)}/>}
    {unpaidOpen&&<Dialog title="Unpaid orders" onClose={()=>setUnpaidOpen(false)}><div className="unpaid-orders">{unpaid.map(o=><div className="unpaid-row" key={o.id}><button className="btn" onClick={()=>{setUnpaidOpen(false);openUnpaid(o);}}>Pay {o.receipt_label} - {o.table_name??'Takeout'} - {money(o.total_cents)}</button><button className="btn" aria-label={`Edit order #${o.receipt_label}`} onClick={()=>editOrder(o)}>Edit</button><button className="btn danger-outline" aria-label={`Cancel order #${o.receipt_label}`} onClick={()=>askVoid(o)}>Cancel</button></div>)}</div><button className="btn" onClick={()=>setUnpaidOpen(false)}>Back to tables</button></Dialog>}
    {billTable&&<TableBill table={billTable} unsent={unsentFor(billTable)} initialMethod={billTable.bill_request?.method} online={state==='Live'} onClose={()=>setBillTable(null)} onEdit={editOrder} onVoid={askVoid} onAdd={()=>{const t=billTable;setBillTable(null);setAskTable({id:t.id,name:t.name,guests:t.party?.guests??1,tag:(t.party?.customer_tag as any)??null,seatedAt:t.party?.seated_at??new Date().toISOString(),takeout:t.kind==='takeout'});}} onTable={()=>{setPartyTable(billTable.id);setBillTable(null);}} onPaid={result=>{tablePaid(result);setBillTable(null);notify('Bill out saved for '+billTable.name);}} onPaidOffline={info=>{setBillTable(null);notify(`No connection · ${info.tableName} paid ${money(info.totalCents)}. Saved on this tablet; it sends by itself when the connection is back.`);}} onPrint={order=>{void printing.send(order,{receipt:true,slip:false});}}/>}
    {partyTable!==null&&(()=>{const t=tables.find(x=>x.id===partyTable);return t?<Dialog title={`Move or join · ${t.name}`} onClose={()=>setPartyTable(null)}><TableParty table={t} tables={tables} waiter={waiter} onDone={message=>{setPartyTable(null);setStatus(message);notify(message);void loadTables().catch(()=>{});}}/></Dialog>:null;})()}
    {takeoutAsk&&<Dialog title="Takeout tab" onClose={()=>setTakeoutAsk(false)}><form className="takeout-start" onSubmit={e=>void openTakeout(e)}><p className="hint">The order goes to the kitchen now and stays on a takeout tab. They pay {waiter?'the cashier ':''}when they pick it up.</p><label>Customer’s name (optional)<input name="name" maxLength={24} autoComplete="off" autoFocus placeholder="e.g. Maria"/></label><p className="hint">Without a name it’s numbered: Takeout 1, Takeout 2…</p><div className="sheet-actions"><button type="button" className="btn ghost" onClick={()=>setTakeoutAsk(false)}>Cancel</button><button className="btn primary" disabled={takeoutBusy}>{takeoutBusy?'Opening…':'Start takeout order'}</button></div></form></Dialog>}
    {houseOpen&&table&&<Dialog title="Ask for approval: on the house?" onClose={()=>{if(!houseBusy)setHouseOpen(false);}}><p>{table.name} · {cartLines.map(l=>`${l.qty} × ${portionLabel(l)}`).join(', ')}</p><p className="hint">{houseOrders.approvers.length?`${houseOrders.approvers.join(' or ')} must approve it. Then the whole order prints on the cashier printer: hand it to the kitchen. It stays off the table’s bill and is never a sale.`:'No admin is set to approve these yet. The owner ticks it in Admin → Staff & access → Admin accounts.'}</p><div className="sheet-actions"><button className="btn" disabled={houseBusy} onClick={()=>setHouseOpen(false)}>Back</button><button className="btn primary" disabled={houseBusy||!houseOrders.approvers.length} onClick={()=>void askHouse()}>{houseBusy?'Sending…':'Ask for approval'}</button></div></Dialog>}
    <PrintProblem printing={printing}/><StationPrintAlert printing={printing}/>
    <BrowserReceipt sheet={printing.sheet??(lastReceipt&&{order:lastReceipt,parts:{receipt:true,slip:false}})} config={menuData?.receipt} paper={printing.paper} logo={printing.logo}/>
  </div>;
}
function Inventory() {
 const {user,ready}=useSession('inventory'); const state=useLive();
 if(!ready)return <div className="loading">Loading inventory…</div>;
 return <div className="inventory-page"><TopBar subtitle="Inventory" state={state} user={user}><StaffMessages/></TopBar><InventoryWorkspace owner={user?.role==='admin'}/></div>;
}
// The admin pages, and which right in admin-accounts.js opens each one.
const ADMIN_PAGES = [['dashboard','Overview','overview'],['sales','Sales & receipts','sales'],['performance','Trends & events','performance'],['tables','Tables & menu','service'],['inventory','Inventory','inventory'],['staff','Staff & access','staff'],['activity','Activity history','activity'],['live','Live panel','overview'],['sheet','Table sheet','sales'],['messages','Messages','messages'],['chat','Chat','chat'],['house','On the house','house'],['admins','Admin accounts','admins']];
const ACCOUNT_NAME = { owner: 'Owner', manager: 'Manager', viewer: 'Viewer', inventory: 'Inventory office' };
// The main owner login sees everything (its admin accounts are under Staff & access). Owners and viewers see every
// page and a manager the ticked ones; On the house and Admin accounts need that extra right. The server checks too.
function pageAllowed(account: AdminAccount | null | undefined, right: string) {
  if (right === 'chat') return true;
  if (right === 'house') return !account || account.powers.includes('house');
  if (right === 'admins') return !!account?.powers.includes('admins');
  return !account || account.role !== 'manager' || account.pages.includes(right);
}
// The inventory office account: the detailed inventory, read only, and nothing else.
function InventoryOffice({ user }: { user: User }) {
  const { toast, notify } = useToast(), state = useLive();
  return <div className="admin-page"><TopBar subtitle="Inventory office" state={state} user={user} onLogout={() => { if (confirm('Log out?')) void logout(); }}/><main className="admin"><InventoryDetails canEdit={false} notify={notify} title="Inventory"/></main><TillMenuAlert/><PriceRiseAlert notify={notify}/><Toast text={toast}/></div>;
}
function Admin() {
  const session = useSession('admin');
  if (session.ready && session.user?.account?.role === 'inventory') return <InventoryOffice user={session.user}/>;
  return <AdminPanel session={session}/>;
}
function AdminPanel({ session }: { session: { user: User | null; ready: boolean } }) {
  const [adminPage,setAdminPage]=useState(() => location.hash.slice(1) || 'dashboard');
  useEffect(()=>{const change=()=>setAdminPage(location.hash.slice(1)||'dashboard');window.addEventListener('hashchange',change);return()=>window.removeEventListener('hashchange',change);},[]);
  const visible=(page:string)=>adminPage===page&&allowed(page);
  const {user,ready}=session,account=user?.account,viewer=account?.role==='viewer',pages=ADMIN_PAGES.filter(p=>pageAllowed(account,p[2])),allowed=(page:string)=>pages.some(p=>p[0]===page);
  const chat=useAdminChats(),house=useHouse(ready&&pageAllowed(account,'house'));
  useEffect(()=>{if(ready&&pages.length&&!pages.some(p=>p[0]===adminPage))location.hash=pages[0][0];},[ready,adminPage,account]); // eslint-disable-line react-hooks/exhaustive-deps
  const [report,setReport]=useState<DayReport|null>(null),[day,setDay]=useState(''),[history,setHistory]=useState<any[]>([]),[unit,setUnit]=useState<'week'|'month'|'year'|'calendar'>('month'),[anchor,setAnchor]=useState(localDay()),[period,setPeriod]=useState<any>(null),[requests,setRequests]=useState<any[]>([]),[security,setSecurity]=useState<any>(null),[inventory,setInventory]=useState<any>(null),[newEvent,setNewEvent]=useState(false); const {toast,notify}=useToast();
  const [menuItems,setMenuItems]=useState<MenuItem[]>([]),[liveTick,setLiveTick]=useState(0),[screens,setScreens]=useState<Record<string,number>|null>(null),[ownerEdit,setOwnerEdit]=useState<Order|null>(null),[ownerVoid,setOwnerVoid]=useState<Order|null>(null);
  const [adminTables,setAdminTables]=useState<DiningTable[]>([]),[resetOpen,setResetOpen]=useState(false),[resetBusy,setResetBusy]=useState(false);
  const [itemRanking, setItemRanking] = useState<Ranking>('quantity');
  useEffect(() => {
    const selected = (event: Event) => {
      const detail = (event as CustomEvent<{date: string; ranking: Ranking}>).detail;
      setDay(detail.date); setItemRanking(detail.ranking); location.hash = 'sales';
      void api<DayReport>('/api/admin/day?date=' + detail.date).then(setReport).catch(() => {});
    };
    window.addEventListener('rairock.sales-date', selected);
    return () => window.removeEventListener('rairock.sales-date', selected);
  }, []);
  const [storeOverview,setStoreOverview]=useState<{date:string;stores:{id:string;name:string;summary:Summary}[]}|null>(null);
  const loadDay=useCallback(async(d=day)=>setReport(await api(`/api/admin/day${d?`?date=${d}`:''}`)),[day]);const loadPeriod=useCallback(async()=>setPeriod(await api(`/api/admin/period?unit=${unit==='calendar'?'year':unit}${unit==='calendar'?'&daily=1':''}&date=${anchor}`)),[unit,anchor]);
  const refresh=useCallback(()=>{setLiveTick(t=>t+1);void api<MenuItem[]>('/api/admin/menu').catch(()=>api<{items:MenuItem[]}>('/api/menu').then(d=>d.items)).then(setMenuItems).catch(()=>{});void api('/api/admin/screens').then(setScreens).catch(()=>{});void api<DiningTable[]>('/api/admin/tables').then(setAdminTables).catch(()=>{});void loadDay().catch(()=>{});void loadPeriod().catch(()=>{});void api('/api/admin/history?days=30').then(setHistory).catch(()=>{});void api('/api/admin/menu-requests').then(setRequests).catch(()=>{});void api('/api/admin/security').then(setSecurity).catch(()=>{});void api('/api/admin/inventory').then(setInventory).catch(()=>{});if(STORE==='ambiente')void api('/api/admin/stores').then(setStoreOverview).catch(()=>{});},[loadDay,loadPeriod]);
  // Reloading every report blocks the server for a moment, so a burst of updates from one order reloads them once.
  const refreshSoon=useSettled(refresh,1500);
  const onEvent=useCallback((e:string,data:any)=>{if(e==='screens.updated')setScreens(data);if(['order.created','order.updated','ticket.updated','menu.requested','menu.updated','inventory.updated','security.updated','stores.updated','tables.updated'].includes(e))refreshSoon();if(e==='inventory.low'){const message=`Low stock: ${data.name} is at ${peso(data.quantity)} ${data.unit}`;notify(message);if(document.hidden&&'Notification'in window&&Notification.permission==='granted')new Notification(`${STORE_NAME} · time to buy`,{body:message,icon:STORE==='rairock'?'/rairock/brand/icon-512.png':'/brand/icon-192.png'});}if(e==='menu.requested'&&document.hidden&&'Notification'in window&&Notification.permission==='granted')new Notification(`${STORE_NAME} · approval needed`,{body:`New menu item: ${data.name}`,icon:STORE==='rairock'?'/rairock/brand/icon-512.png':'/brand/icon-192.png'});},[refreshSoon,notify]);const state=useLive(onEvent);
  useEffect(()=>{if(!ready)return;refresh();},[ready,refresh]);useEffect(()=>{if(ready)void loadPeriod().catch(()=>{});},[ready,loadPeriod]);
  if(!ready)return <div className="loading">Opening dashboard…</div>;
  const s=report?.summary;const d=period;const maxSales=Math.max(1,...(d?.buckets??[]).map((b:any)=>b.gross_cents));
  async function decide(id:number,decision:'approve'|'reject',form?:HTMLFormElement){let body:any={decision};if(form){const f=new FormData(form);body={...body,name:f.get('name'),category:f.get('category'),priceCents:Math.round(Number(f.get('price'))*100)};}try{await api(`/api/admin/menu-requests/${id}`,{method:'POST',body});notify(decision==='approve'?'Menu item approved':'Menu request rejected');refresh();}catch(e){notify((e as Error).message);}}
  async function updateThreshold(item:any,threshold:number){try{await api(`/api/admin/inventory/${item.id}`,{method:'PATCH',body:{expectedVersion:item.version,threshold}});refresh();}catch(e){notify((e as Error).message);}}
  async function uploadOwnerKey(){try{const {options,challengeId}=await api<any>('/api/admin/passkeys/options',{method:'POST',body:{}});const response=await startRegistration({optionsJSON:options});await api('/api/passkeys/register',{method:'POST',body:{challengeId,response,device:'This device'}});notify('Owner passkey added');refresh();}catch(e){notify((e as Error).message);}}
  async function addCustomEvent(e:FormEvent<HTMLFormElement>){e.preventDefault();const f=new FormData(e.currentTarget);try{await api('/api/admin/events',{method:'POST',body:{name:f.get('name'),start:f.get('start'),end:f.get('end'),kind:f.get('kind'),note:f.get('note')}});setNewEvent(false);void loadPeriod();}catch(e){notify((e as Error).message);}}
  async function toggleEvent(e:EventRow,hidden:boolean){try{await api('/api/admin/events/visibility',{method:'POST',body:{key:e.key,hidden}});void loadPeriod();}catch(err){notify((err as Error).message);}}
  async function deleteEvent(e:EventRow){try{await api(`/api/admin/events/${e.custom_id}`,{method:'DELETE'});void loadPeriod();}catch(err){notify((err as Error).message);}}
  const showDay=(v:string)=>{setDay(v);void api<DayReport>(`/api/admin/day?date=${v}`).then(setReport).catch(e=>notify((e as Error).message));};
  const jumpDay=(v:string)=>{location.hash='sales';showDay(v);};
  const badge=(id:string)=>id==='tables'?requests.length:id==='chat'?chat.unread:id==='house'?house.waiting.length:0;
  return <div className="admin-page owner-layout"><TopBar subtitle={account?ACCOUNT_NAME[account.role]:'Owner’s dashboard'} state={state} user={user} onLogout={()=>{if(confirm('Log out of the owner’s dashboard?'))void logout();}}><button className="btn ghost small" onClick={async()=>{if('Notification'in window)await Notification.requestPermission();}}>Turn on alerts</button>{!account&&<button className="btn ghost small" onClick={()=>setResetOpen(true)}>Reset statistics</button>}</TopBar>{<aside className="owner-sidebar"><nav aria-label="Admin pages">{pages.map(([id,label])=><a key={id} href={'#'+id} aria-current={adminPage===id?'page':undefined}><span aria-hidden="true">{['▦','▤','↗','◫','▧','◎','◉','◉','▤','✉','✉','★','◎'][ADMIN_PAGES.findIndex(p=>p[0]===id)]??'◉'}</span>{label}{badge(id)>0&&<b>{badge(id)}</b>}</a>)}</nav><div className="owner-shortcuts"><small>SERVICE SCREENS</small><a href="/rairock/terminal">General terminal</a><a href="/rairock/pos">Open POS ↗</a><a href="/rairock/kitchen">Open kitchen ↗</a></div></aside>}<main className="admin">
    {viewer&&<p className="view-only" role="note">You’re signed in as a <strong>Viewer</strong>: you can see everything here but not change it. Ask the owner for more access.</p>}
    {adminPage!=='chat'&&chat.unread>0&&<div className="low-stock-alert" role="status"><span>💬 <strong>{chat.unread} new chat message{chat.unread===1?'':'s'}</strong> from {chat.chats.filter(c=>c.unread).map(c=>c.name).join(', ')}</span><a className="btn small" href="#chat">Open chat</a></div>}
    {security?.backupProblem&&(!account||account.role==='owner')&&<div className="low-stock-alert" role="alert"><span><strong>No daily copy.</strong> {security.backupProblem}</span></div>}
    {(()=>{const low=(inventory?.items??[]).filter((i:any)=>i.low);return low.length>0&&adminPage!=='inventory'&&allowed('inventory')&&<div className="low-stock-alert" role="status"><span><strong>Low stock · {low.length} item{low.length===1?'':'s'} to buy:</strong> {low.slice(0,6).map((i:any)=>i.name).join(', ')}{low.length>6?` and ${low.length-6} more`:''}</span><a className="btn small" href="#inventory">Open inventory</a></div>;})()}
    {visible('dashboard')&&<><KpiDashboard/><OverviewInsights/></>}
    {visible('sheet')&&<TableSheet report={report} canExport={!account||account.role==='owner'} notify={notify} onDay={showDay}/>}
    {visible('messages')&&<AdminMessages notify={notify}/>}
    {visible('chat')&&<AdminChat chats={chat.chats}/>}
    {visible('house')&&<HousePage house={house} notify={notify}/>}
    {visible('admins')&&<AccountsPanel notify={notify}/>}
    {visible('activity')&&<ActivityHistory liveTick={liveTick}/>}
    {visible('live')&&<LivePanel tables={adminTables} lowStock={(inventory?.items??[]).filter((i:any)=>i.low)} liveTick={liveTick} screens={screens}/>}
    {visible('performance')&&<TableHeatmap tables={adminTables}/>}
    {visible('staff')&&!account&&<section className="panel"><OwnerPassword notify={notify}/></section>}
    {ownerEdit&&<ReceiptEditor order={ownerEdit} menu={menuItems} onClose={()=>setOwnerEdit(null)} onSaved={refresh} notify={notify}/>}
    {ownerVoid&&<VoidDialog order={ownerVoid} onClose={()=>setOwnerVoid(null)} onSaved={refresh} notify={notify}/>}
    {visible('tables')&&<TablesAdmin tables={adminTables} refresh={refresh} notify={notify}/>}
    {visible('tables')&&<MenuEditor menu={menuItems} refresh={refresh} notify={notify}/>}
    {visible('tables')&&<PriceRisePanel notify={notify}/>}
    {visible('tables')&&<>    {requests.length>0&&<section className="panel requests"><h2>Menu approvals <span className="pill new">{requests.length} waiting</span></h2><p className="hint">Review name, category and price before approving.</p><div className="request-list">{requests.map(r=><form className="request" key={r.id} onSubmit={e=>{e.preventDefault();void decide(r.id,'approve',e.currentTarget);}}><label>Name<input name="name" defaultValue={r.name}/></label><label>Category<input name="category" defaultValue={r.category}/></label><label>Price<input name="price" type="number" step="0.01" defaultValue={(r.price_cents/100).toFixed(2)}/></label><div className="request-actions"><button type="button" className="btn ghost" onClick={()=>void decide(r.id,'reject')}>Reject</button><button className="btn primary">Approve</button></div></form>)}</div></section>}
</>}
    {visible('sales')&&<SalesReport notify={notify}/>}
    {visible('sales')&&<>
    {storeOverview&&<section className="panel"><h2>Both stores · today</h2><div className="admin-columns">{storeOverview.stores.map(store=><div className="tile" key={store.id}><div className="label">{store.name}</div><div className="value">{money(store.summary.gross_cents)}</div><div className="delta">{store.summary.order_count} receipts · {store.summary.void_count} voids</div><a className="btn small" href={store.id==='rairock'?'/rairock/admin':'/admin'}>Open {store.name} admin</a></div>)}</div></section>}
    <div className="day-nav"><NavigationArrow direction="previous" label="Previous day" onClick={()=>jumpDay(shiftDate(report?.date??todayDate(),-1))}/><h1>{report?.isToday?'Today':dateLabel(report?.date)}</h1><NavigationArrow direction="next" label="Next day" disabled={report?.isToday} onClick={()=>jumpDay(shiftDate(report?.date??todayDate(),1))}/><input type="date" value={report?.date??''} max={todayDate()} onChange={e=>jumpDay(e.target.value)}/>{!report?.isToday&&<button className="btn small" onClick={()=>{setDay('');void api<DayReport>('/api/admin/day').then(setReport).catch(()=>{});}}>Back to today</button>}</div>
    {s&&<div className="tiles"><Metric label="Gross sales" value={money(s.gross_cents)}/><Metric label="Receipts" value={s.order_count}/><Metric label="Average sale" value={s.order_count?money(Math.round(s.gross_cents/s.order_count)):'—'}/><Metric label="Voided" value={`${s.void_count} · ${money(s.void_cents)}`}/></div>}{s&&<PaymentTotals summary={s}/>}
    <div className="admin-columns"><Panel title="Items sold"><RankingControl value={itemRanking} onChange={setItemRanking}/><p>Item sales before receipt discounts and tax. Voids excluded.</p><Table headers={['Rank','Item','Qty','Sales']}>{rankItems(report?.topItems??[],itemRanking).map((i,index)=><tr key={i.name}><td>{index+1}</td><td>{i.name}</td><td className="num">{i.qty}</td><td className="num">{money(i.revenue_cents)}</td></tr>)}</Table></Panel><OrdersList orders={[...(report?.orders??[]),...(report?.openOrders??[])]} visits={report?.tableVisits??[]} canEdit={!viewer} onEdit={setOwnerEdit} onVoid={setOwnerVoid}/></div>
    <TableVisits visits={report?.tableVisits??[]} tableNames={adminTables.map(t=>t.name)}/>
    <ShiftReports date={report?.date}/>
    <div className="admin-columns"><Panel title="Activity log"><ul className="log-list">{report?.logs.map((l:any)=><li key={l.id}><span className="log-time">{time(l.at)}</span><b className="log-actor">{l.actor_name??l.actor}</b><span>{l.message}</span></li>)}</ul></Panel><Panel title="Daily performance · last 30 days"><Table headers={['Date','Receipts','Gross sales','Voids']}>{history.map(h=><tr key={h.date} className="history-row" onClick={()=>jumpDay(h.date)}><td>{dateLabel(h.date)}</td><td>{h.order_count}</td><td>{money(h.gross_cents)}</td><td>{h.void_count||'—'}</td></tr>)}</Table></Panel></div>
    </>}
    {visible('performance')&&<section className="panel perf"><div className="perf-head"><h2>Performance</h2><div className="perf-units">{(['week','month','year','calendar'] as const).map(u=><button className={`chip ${unit===u?'active':''}`} key={u} onClick={()=>setUnit(u)}>{u==='calendar'?'Full calendar':u[0].toUpperCase()+u.slice(1)}</button>)}</div><div className="perf-nav"><NavigationArrow direction="previous" label="Previous period" onClick={()=>setAnchor(shiftAnchor(anchor,unit,-1))}/><strong>{d?.start?dateLabel(d.start):dateLabel(anchor)}</strong><NavigationArrow direction="next" label="Next period" onClick={()=>setAnchor(shiftAnchor(anchor,unit,1))}/><input type="date" value={anchor} max={todayDate()} onChange={e=>setAnchor(e.target.value)}/></div></div>{d&&<><div className="tiles perf-tiles"><Metric label="Gross sales" value={money(d.summary?.gross_cents)} note={periodChange(d.summary?.gross_cents,d.previous?.gross_cents,d.unit)}/><Metric label="Receipts" value={d.summary?.order_count??0} note={periodChange(d.summary?.order_count,d.previous?.order_count,d.unit)}/><Metric label="Average sale" value={d.summary?.order_count?money(Math.round(d.summary.gross_cents/d.summary.order_count)):'—'}/><Metric label="Average per day" value={d.elapsedDays?money(Math.round(d.summary.gross_cents/d.elapsedDays)):'—'} note={`${d.summary?.trading_days??0} of ${d.elapsedDays} days with sales`}/><Metric label="Voided" value={`${d.summary?.void_count??0} · ${money(d.summary?.void_cents??0)}`}/></div>{unit==='calendar'?<FullCalendar period={d} onDay={jumpDay}/>:<div className="chart-bars">{d.buckets?.map((b:any)=><button className="chart-bar" key={b.key} title={`${b.key}: ${money(b.gross_cents)}`} onClick={()=>unit!=='year'&&jumpDay(b.key)}><span style={{height:`${Math.max(2,b.gross_cents/maxSales*100)}%`}}/><small>{unit==='year'?b.key.slice(5):b.key.slice(-2)}</small></button>)}</div>}<div className="perf-columns"><div><h3>Summary</h3><ul className="insights">{periodInsights(d).map((line,i)=><li key={i}>{line}</li>)}</ul></div><div><h3>Best sellers</h3><Table headers={['Item','Qty','Sales']}>{d.topItems?.map((i:any)=><tr key={i.name}><td>{i.name}</td><td>{i.qty}</td><td>{money(i.revenue_cents)}</td></tr>)}</Table></div></div><EventsBlock events={d.events??[]} onToggle={toggleEvent} onDelete={deleteEvent} onAdd={()=>setNewEvent(true)}/><details className="perf-table"><summary>Show the numbers as a table</summary><Table headers={[d.unit==='year'?'Month':'Day','Receipts','Gross sales','Average sale','Voids']}>{d.buckets?.filter((b:any)=>!b.future).map((b:any)=><tr key={b.key}><td>{b.key}</td><td>{b.order_count}</td><td>{money(b.gross_cents)}</td><td>{b.order_count?money(Math.round(b.gross_cents/b.order_count)):'—'}</td><td>{b.void_count||'—'}</td></tr>)}</Table></details></>}</section>
    }
    {visible('staff')&&<section className="panel security"><h2>Staff & sign-in</h2><p className="hint">Each person can use Face ID, Touch ID, or a fingerprint passkey. Biometric data stays on their device.</p><div className="admin-columns"><StaffRoster security={security} refresh={refresh} notify={notify}/><div>{!account&&<><h3>Your sign-in (owner)</h3><ul className="device-list">{(security?.passkeys??[]).filter((p:any)=>p.role==='admin').map((p:any)=><li key={p.id}>{p.device??'Device'} · added {dateLabel(p.created_at?.slice(0,10))}<button className="link danger-link" onClick={async()=>{await api(`/api/admin/passkeys/${encodeURIComponent(p.id)}`,{method:'DELETE'});refresh();}}>Forget device</button></li>)}</ul><button className="btn" onClick={()=>void uploadOwnerKey()}>Set up Face ID / Touch ID on this device</button></>}<SharedPins security={security} refresh={refresh} notify={notify} request={(url,options)=>api(url,options)}/></div></div></section>
    }
    {visible('staff')&&!account&&<AccountsPanel notify={notify} onChanged={refresh}/>}
    {visible('staff')&&<PinHistory/>}
    {visible('inventory')&&<InventoryWorkspace owner/>}
  </main><Toast text={toast}/><TillMenuAlert/><PriceRiseAlert notify={notify}/><HouseAlert house={house} hidden={adminPage==='house'} notify={notify}/>{allowed('messages')&&<ReplyAlert hidden={adminPage==='messages'} onOpen={()=>{location.hash='messages';}}/>}{resetOpen&&<Dialog title="Reset statistics?" onClose={()=>{if(!resetBusy)setResetOpen(false);}}><form onSubmit={async e=>{e.preventDefault();const password=String(new FormData(e.currentTarget).get('password')??'');setResetBusy(true);try{const r=await api<any>('/api/admin/reset-statistics',{method:'POST',body:{password}});setResetOpen(false);notify(`Statistics reset · ${r.cleared} orders cleared · copy saved as ${r.backup}`);refresh();}catch(err){notify((err as Error).message);}finally{setResetBusy(false);}}}><p>This sets the sales statistics back to zero: every order and receipt, the dashboards, reports, activity history and order numbers start again.</p><p><strong>It does not touch</strong> the menu, tables, stock balances, staff or settings. A full copy of the database is saved on the server first (in the rairock-backups folder).</p><p className="hint">Use it once, before opening for real, to clear test sales. Download the sales report first if you need it.</p><label>Owner password<input name="password" className="masked" autoComplete="off" required/></label><div className="sheet-actions"><button type="button" className="btn ghost" disabled={resetBusy} onClick={()=>setResetOpen(false)}>Cancel</button><button className="btn primary danger" disabled={resetBusy}>{resetBusy?'Resetting…':'Reset statistics'}</button></div></form></Dialog>}{newEvent&&<Dialog title="Add an event" onClose={()=>setNewEvent(false)}><form onSubmit={addCustomEvent}><label>Event name<input name="name" maxLength={60} required/></label><label>From<input name="start" type="date" required/></label><label>To<input name="end" type="date" required/></label><label>Where<select name="kind"><option value="iligan">★ Iligan City</option><option value="national">● Philippines</option></select></label><label>Note (optional)<input name="note"/></label><div className="sheet-actions"><button type="button" className="btn ghost" onClick={()=>setNewEvent(false)}>Cancel</button><button className="btn primary">Add event</button></div></form></Dialog>}</div>;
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
  const loginRole=(['pos','waiter','kitchen','inventory','admin'].includes(params.get('role')??'')?params.get('role'):'admin') as Role;
  useEffect(()=>{
    const role:Role|undefined=path==='/login'||path==='/login.html'?loginRole:(['pos','waiter','kitchen','inventory','admin'].includes(path.slice(1))?path.slice(1) as Role:undefined);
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
    // Every screen keeps its app files on the tablet: it opens at once, and still opens when the wifi is down.
    if(path!=='/login'&&path!=='/login.html'&&'serviceWorker'in navigator&&window.isSecureContext)void navigator.serviceWorker.register(storeUrl('/sw.js'),{scope:storeUrl('/')}).catch(()=>{});
  },[path]);
  if(path==='/login'||path==='/login.html')return <Login role={loginRole}/>;
  if(path==='/pos')return <Pos role="pos"/>;
  if(path==='/waiter')return <Pos role="waiter"/>;
  if(path==='/kitchen')return <UpdatedKitchen/>;
  if(path==='/inventory')return <Inventory/>;
  if(path==='/admin')return <Admin/>;
  if(path==='/terminal')return <Picker/>;
  if(path==='/terminal/all')return <Terminal/>;
  return <Picker/>;
}
createRoot(document.getElementById('root')!).render(<React.StrictMode><AppErrorBoundary><App/><TabletInput/><RestartNeeded/><BusinessUndo/><ScreenKeyboard/></AppErrorBoundary></React.StrictMode>);

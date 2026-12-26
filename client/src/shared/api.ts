import { rid } from './format';
import { screenPath, storageKey, storeUrl, STORE } from './store';
import type { Role } from './types';
import { askStaffCode, currentSessionCode } from './staff-code';

// Every change keeps its identifier on the tablet until the server has answered, so one sent again after a lost answer is
// never saved twice. Once it is answered the note goes, or a year of service would fill the tablet's storage.
const NOTES = ['inventory.write:', 'inventory.order-operation:', 'inventory.resolved:'].map(storageKey);
function dropNotes(id?: string) {
  try {
    const notes = Object.keys(localStorage).filter((key) => NOTES.some((prefix) => key.startsWith(prefix)));
    if (!id && notes.length < 300) return; // at the start: only what earlier versions left behind
    for (const key of notes) if (!id || localStorage.getItem(key) === id || key.endsWith(`:${id}`)) localStorage.removeItem(key);
  } catch { /* storage blocked */ }
}
dropNotes();

// timeoutMs: on wifi that's connected but not getting through, give up and fail like an offline request (no status).
export async function api<T = any>(url: string, options: { method?: string; body?: unknown; form?: FormData; redirectOnUnauthorized?: boolean; timeoutMs?: number; staffCode?: string } = {}): Promise<T> {
  if (options.body && ((options.method==='PATCH' && /^\/api\/orders\/\d+$/.test(url)) || (options.method==='POST' && /\/void$/.test(url)))) {
    const body=options.body as any;
    if(!body.operationId) {
      const key=storageKey('inventory.order-operation:'+url+':'+JSON.stringify(body));
      let id=localStorage.getItem(key);if(!id){id=rid();localStorage.setItem(key,id);}
      options={...options,body:{...body,operationId:id}};
    }
  }
  const originalBody=options.body as any;
  const operationKey=originalBody?.operationId??originalBody?.clientId;
  const recoveryKey=operationKey?storageKey('inventory.resolved:'+url+':'+operationKey):null;
  if(recoveryKey){
    const recovered=JSON.parse(localStorage.getItem(recoveryKey)??'null');
    if(recovered?.original===JSON.stringify(originalBody))options={...options,body:recovered.body};
  }
  const code = options.staffCode ?? currentSessionCode();
  // The tablet's own time goes along, so an order that waited is placed rightly even when its clock is off.
  const headers: HeadersInit = { 'X-Rairock-Screen': roleFromPath(), 'X-Client-Time': String(Date.now()), ...(code ? { 'X-Staff-Code': code } : {}), ...(options.form ? {} : options.body ? { 'Content-Type': 'application/json' } : {}) };
  const timeoutMs = options.timeoutMs ?? (options.form ? 180_000 : (options.method ?? 'GET') === 'GET' ? 30_000 : 60_000);
  let response: Response, payload: any;
  try {
    response = await fetch(storeUrl(url), { method: options.method ?? 'GET', credentials: 'same-origin', headers, body: options.form ?? (options.body ? JSON.stringify(options.body) : undefined), signal: AbortSignal.timeout(timeoutMs) });
    // An answer cut off half way is no answer: what it said, such as whether a sale was saved, isn't known.
    const text = await response.text();
    try { payload = text ? JSON.parse(text) : {}; } catch { if (response.ok) throw new Error('unreadable'); payload = {}; }
    // While the server restarts, the host in front of it answers for it: that is no answer either.
    if ([502, 503, 504].includes(response.status) && typeof payload?.error !== 'string') throw new Error('restarting');
  } catch { throw new Error('No answer from the server. Check the wifi, then try again.'); }
  if (response.status === 401) {
    if (options.redirectOnUnauthorized !== false) { clearCachedSessions(); location.href = storeUrl(`/login?role=${roleFromPath()}`); }
    throw Object.assign(new Error(payload.error ?? 'Please log in'), { status: 401 });
  }
  // The action needs the staff code of the person doing it: ask, then send the same request again.
  if (response.status === 403 && payload.needsCode) {
    const typed = await askStaffCode(options.staffCode ? payload.error : `Enter your staff code to ${payload.action ?? 'continue'}`);
    if (typed) return api<T>(url, { ...options, staffCode: typed });
  }
  if (!response.ok) throw Object.assign(new Error(payload.error ?? `Request failed (${response.status})`), { status: response.status, ...payload });
  if (operationKey) dropNotes(String(operationKey));
  if (payload.undoId && STORE === 'ambiente') { window.dispatchEvent(new CustomEvent('dining.saved', { detail: payload.undoId })); window.dispatchEvent(new Event('dining.business')); }
  return payload as T;
}
export function roleFromPath(): Role { const p = screenPath().slice(1); return (['pos', 'waiter', 'kitchen', 'inventory', 'admin'].includes(p) ? p : 'admin') as Role; }
export function clearCachedSessions() { for (const role of ['pos', 'waiter', 'kitchen', 'inventory', 'admin']) localStorage.removeItem(storageKey(`session.${role}`)); }
// A tab opened from the general terminal goes back to its panel picker when you sign out, so the next person picks their own panel.
const TERMINAL_KEY = () => storageKey('viaTerminal');
export function markViaTerminal() { try { sessionStorage.setItem(TERMINAL_KEY(), '1'); } catch { /* storage blocked: sign-out goes to the panel's own login */ } }
export function viaTerminal() { try { return sessionStorage.getItem(TERMINAL_KEY()) === '1'; } catch { return false; } }
export async function logout() { await fetch(storeUrl('/api/logout'), { method: 'POST', credentials: 'same-origin', headers: { 'X-Rairock-Screen': roleFromPath() }, signal: AbortSignal.timeout(5000) }).catch(() => {}); localStorage.removeItem(storageKey(`session.${roleFromPath()}`)); location.href = storeUrl(viaTerminal() ? '/terminal' : `/login?role=${roleFromPath()}`); }

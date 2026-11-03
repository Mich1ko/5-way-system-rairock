import { resolveStockProblem } from '../inventory/StockPrompt';
import { rid } from './format';
import { screenPath, storageKey, storeUrl, STORE } from './store';
import type { Role } from './types';

// timeoutMs: on wifi that's connected but not getting through, give up and fail like an offline request (no status).
export async function api<T = any>(url: string, options: { method?: string; body?: unknown; form?: FormData; redirectOnUnauthorized?: boolean; timeoutMs?: number } = {}): Promise<T> {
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
  const headers: HeadersInit = { 'X-Rairock-Screen': roleFromPath(), ...(options.form ? {} : options.body ? { 'Content-Type': 'application/json' } : {}) };
  const response = await fetch(storeUrl(url), { method: options.method ?? 'GET', credentials: 'same-origin', headers, body: options.form ?? (options.body ? JSON.stringify(options.body) : undefined), ...(options.timeoutMs ? { signal: AbortSignal.timeout(options.timeoutMs) } : {}) });
  const payload = await response.json().catch(() => ({}));
  if (response.status === 401) {
    if (options.redirectOnUnauthorized !== false) { clearCachedSessions(); location.href = storeUrl(`/login?role=${roleFromPath()}`); }
    throw Object.assign(new Error(payload.error ?? 'Please log in'), { status: 401 });
  }
  if (!response.ok && ['STOCK_SHORTAGE','STOCK_RETURNS_REQUIRED'].includes(payload.code)) {
    const cleanBody={...options.body as any};delete cleanBody.stockApprovalId;
    const body = await resolveStockProblem(payload, cleanBody);
    if (body) {
      if(recoveryKey){const previous=JSON.parse(localStorage.getItem(recoveryKey)??'null');localStorage.setItem(recoveryKey,JSON.stringify({original:previous?.original??JSON.stringify(originalBody),body}));}
      return api<T>(url, {...options, body});
    }
  }
  if (!response.ok) throw Object.assign(new Error(payload.error ?? `Request failed (${response.status})`), { status: response.status, ...payload });
  if (payload.undoId && STORE === 'ambiente') { window.dispatchEvent(new CustomEvent('dining.saved', { detail: payload.undoId })); window.dispatchEvent(new Event('dining.business')); }
  return payload as T;
}
export function roleFromPath(): Role { const p = screenPath().slice(1); return (['pos', 'barista', 'kitchen', 'inventory', 'admin'].includes(p) ? p : 'admin') as Role; }
export function clearCachedSessions() { for (const role of ['pos', 'barista', 'kitchen', 'inventory', 'admin']) localStorage.removeItem(storageKey(`session.${role}`)); }
// A tab opened from the general terminal goes back to its panel picker when you sign out, so the next person picks their own panel.
const TERMINAL_KEY = () => storageKey('viaTerminal');
export function markViaTerminal() { try { sessionStorage.setItem(TERMINAL_KEY(), '1'); } catch { /* storage blocked: sign-out goes to the panel's own login */ } }
export function viaTerminal() { try { return sessionStorage.getItem(TERMINAL_KEY()) === '1'; } catch { return false; } }
export async function logout() { await fetch(storeUrl('/api/logout'), { method: 'POST', credentials: 'same-origin', headers: { 'X-Rairock-Screen': roleFromPath() } }).catch(() => {}); localStorage.removeItem(storageKey(`session.${roleFromPath()}`)); location.href = storeUrl(viaTerminal() ? '/terminal' : `/login?role=${roleFromPath()}`); }

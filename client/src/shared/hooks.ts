import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { io, Socket } from 'socket.io-client';
import { clearCachedSessions, roleFromPath } from './api';
import { storageKey, STORE, storeUrl } from './store';
import type { Role, User } from './types';

// What the server tells a screen as it happens. Each also goes out as a window event, so the messages, shifts,
// requests and alerts refresh themselves without being passed down through every screen.
export const LIVE_EVENTS = ['order.created','order.updated','order.paid','ticket.updated','menu.requested','menu.updated','menu.tillChanged','menu.priceRise','inventory.updated','inventory.low','security.updated','stores.updated','tables.updated','dining.updated','screens.updated','pickup.updated','requests.updated','messages.updated','chat.updated','shift.ended','house.updated','pin.used','slips.unprinted','printers.updated'];
const WINDOW_EVENT: Record<string, string> = { 'messages.updated': 'messages.live', 'chat.updated': 'chat.live', 'house.updated': 'house.live', 'menu.updated': 'menu.live', 'menu.tillChanged': 'menutill.live', 'menu.priceRise': 'pricerise.live', 'requests.updated': 'pos.requests', 'pin.used': 'admin.pin', 'inventory.updated': 'inventory.refresh', 'printers.updated': 'printers.live' };
export function announceLive(event: string, data?: any) {
  if (WINDOW_EVENT[event]) window.dispatchEvent(new CustomEvent(WINDOW_EVENT[event], { detail: data }));
  if (['shift.ended', 'order.created', 'order.updated', 'order.paid'].includes(event)) window.dispatchEvent(new Event('shift.live'));
}
// After the connection comes back, catch up on what came in while it was gone.
export const catchUpLive = () => { for (const name of ['messages.live', 'chat.live', 'house.live', 'pos.requests', 'printers.live']) window.dispatchEvent(new Event(name)); };

// Runs a loader one request at a time. A call made while one is on its way waits for one more after it, so ten updates
// in a row cost two requests, and a slow old answer can never land on top of a newer one.
export function oneAtATime(load: () => Promise<void>) {
  let running: Promise<void> | null = null, next: Promise<void> | null = null;
  const start = () => { const run = load().finally(() => { if (running === run) running = null; }); running = run; return run; };
  return () => running ? next ??= running.catch(() => {}).then(() => { next = null; return start(); }) : start();
}

// One order sends out several updates at once. This answers the whole burst with a single call, `wait` ms after its first.
export function useSettled(action: () => void, wait: number) {
  const latest = useRef(action), timer = useRef<number | undefined>(undefined); latest.current = action;
  useEffect(() => () => { window.clearTimeout(timer.current); timer.current = undefined; }, []);
  return useCallback(() => { timer.current ??= window.setTimeout(() => { timer.current = undefined; latest.current(); }, wait); }, [wait]);
}

// A list that several updates in a row ask for again: `load` asks at once, and once more at the end of a burst. An answer
// for what was asked before (another week, another range) doesn't replace the newer one.
export function useFresh<T>(fetcher: () => Promise<T>, show: (value: T) => void, failed: (error: Error) => void) {
  const latest = useRef(fetcher), use = useRef({ show, failed }); latest.current = fetcher; use.current = { show, failed };
  return useMemo(() => oneAtATime(async () => {
    try { const value = await fetcher(); if (latest.current === fetcher) use.current.show(value); }
    catch (e) { if (latest.current === fetcher) use.current.failed(e as Error); }
  }), [fetcher]);
}

export function useSession(role: Role) {
  const [user, setUser] = useState<User | null>(null);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let active = true;
    const check = async () => {
      setReady(false);
      try {
        // On wifi that isn't getting through, the screen opens from what the tablet remembers instead of waiting.
        const response = await fetch(storeUrl(`/api/me?role=${role}`), { credentials: 'same-origin', cache: 'no-store', headers: { 'X-Rairock-Screen': role }, signal: AbortSignal.timeout(5000) });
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
// What the server asks a screen directly: whether it prints its own slips, or to print another station's.
// `share` says which of the restaurant's printers this tablet holds (see printerHolders in slip-funnel.js).
export type LiveAsks = { status?: () => object; takeover?: (data: any) => Promise<boolean>; share?: () => object | null };
export function useLive(onEvent?: (event: string, data: any) => void, asks?: LiveAsks) {
  const asked = useRef(asks); asked.current = asks;
  const [state, setState] = useState<'Connecting' | 'Live' | 'Offline'>('Connecting');
  const refreshReports = useSettled(() => window.dispatchEvent(new Event('rairock.live')), 1500);
  useEffect(() => {
    // Try again quickly: the usual waits grow to 5 s, and a request that hangs is given 20 s.
    const socket: Socket = io({ withCredentials: true, reconnectionDelay: 500, reconnectionDelayMax: 2500, timeout: 8000, auth: { store: STORE, screen: roleFromPath(), mirror: window.self !== window.top } });
    const share = () => { if (socket.connected) socket.emit('printer.share', asked.current?.share?.() ?? null); };
    window.addEventListener('printer.share', share);
    socket.on('connect', () => { setState('Live'); share(); catchUpLive(); });
    // The server asks before the till decides whether to print a paper slip: a screen that answers is really there.
    socket.on('screen.check', (answer?: (r: object) => void) => answer?.(asked.current?.status?.() ?? {}));
    socket.on('slips.takeover', async (data: any, answer?: (r: object) => void) => answer?.({ ok: await (asked.current?.takeover?.(data) ?? Promise.resolve(false)).catch(() => false) }));
    // The server closing the connection itself (a restart) isn't retried by the library.
    socket.on('disconnect', (reason) => { setState('Offline'); if (reason === 'io server disconnect') socket.connect(); });
    // A tablet that slept, or moved between wifi and nothing, can sit on a dead connection that still looks alive.
    // When it wakes, ask the server; without an answer, connect again now instead of waiting to notice.
    let checking = false, tried = Date.now();
    const reconnect = () => { tried = Date.now(); socket.disconnect(); socket.connect(); };
    const check = () => {
      if (document.visibilityState === 'hidden' || checking) return;
      if (!socket.connected) { if (Date.now() - tried > 2000) reconnect(); return; }
      checking = true;
      socket.timeout(4000).emit('alive', (error: Error | null) => { checking = false; if (!error) setState('Live'); else if (socket.active) reconnect(); });
    };
    const offline = () => setState('Offline');
    window.addEventListener('online', check); window.addEventListener('focus', check); window.addEventListener('offline', offline);
    document.addEventListener('visibilitychange', check);
    socket.on('connect_error', (e) => { setState('Offline'); if (e.message === 'unauthorized') { clearCachedSessions(); location.href = storeUrl(`/login?role=${roleFromPath()}`); } });
    LIVE_EVENTS.forEach((event) => socket.on(event, (data) => { announceLive(event, data); if(['dining.updated','ticket.updated','order.updated','order.created','pickup.updated'].includes(event)) window.dispatchEvent(new Event('dining.live')); if(['order.created','order.updated','ticket.updated','inventory.updated','tables.updated'].includes(event)) refreshReports(); onEvent?.(event, data); }));
    return () => {
      window.removeEventListener('online', check); window.removeEventListener('focus', check); window.removeEventListener('offline', offline);
      document.removeEventListener('visibilitychange', check); window.removeEventListener('printer.share', share);
      socket.disconnect();
    };
  }, [onEvent, refreshReports]);
  return state;
}
export function useToast() {
  const [toast, setToast] = useState('');
  // Each message stays its full time: a new one restarts the clock instead of being cleared by the last one's.
  const timer = useRef<number | undefined>(undefined);
  const notify = useCallback((value: string) => { setToast(value); window.clearTimeout(timer.current); timer.current = window.setTimeout(() => setToast(''), 4500); }, []);
  return { toast, notify };
}

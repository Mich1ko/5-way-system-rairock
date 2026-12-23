import { useCallback, useEffect, useState } from 'react';
import { io, Socket } from 'socket.io-client';
import { clearCachedSessions, roleFromPath } from './api';
import { storageKey, STORE, storeUrl } from './store';
import type { Role, User } from './types';

// What the server tells a screen as it happens. Each also goes out as a window event, so the messages, shifts,
// requests and alerts refresh themselves without being passed down through every screen.
export const LIVE_EVENTS = ['order.created','order.updated','order.paid','ticket.updated','menu.requested','menu.updated','menu.tillChanged','menu.priceRise','inventory.updated','inventory.low','security.updated','stores.updated','tables.updated','dining.updated','screens.updated','pickup.updated','requests.updated','messages.updated','chat.updated','shift.ended','house.updated','pin.used'];
const WINDOW_EVENT: Record<string, string> = { 'messages.updated': 'messages.live', 'chat.updated': 'chat.live', 'house.updated': 'house.live', 'menu.updated': 'menu.live', 'menu.tillChanged': 'menutill.live', 'menu.priceRise': 'pricerise.live', 'requests.updated': 'pos.requests', 'pin.used': 'admin.pin', 'inventory.updated': 'inventory.refresh' };
export function announceLive(event: string, data?: any) {
  if (WINDOW_EVENT[event]) window.dispatchEvent(new CustomEvent(WINDOW_EVENT[event], { detail: data }));
  if (['shift.ended', 'order.created', 'order.updated', 'order.paid'].includes(event)) window.dispatchEvent(new Event('shift.live'));
}
// After the connection comes back, catch up on what came in while it was gone.
export const catchUpLive = () => { for (const name of ['messages.live', 'chat.live', 'house.live', 'pos.requests']) window.dispatchEvent(new Event(name)); };

export function useSession(role: Role) {
  const [user, setUser] = useState<User | null>(null);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let active = true;
    const check = async () => {
      setReady(false);
      try {
        const response = await fetch(storeUrl(`/api/me?role=${role}`), { credentials: 'same-origin', cache: 'no-store', headers: { 'X-Rairock-Screen': role } });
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
export function useLive(onEvent?: (event: string, data: any) => void) {
  const [state, setState] = useState<'Connecting' | 'Live' | 'Offline'>('Connecting');
  useEffect(() => {
    const socket: Socket = io({ withCredentials: true, auth: { store: STORE, screen: roleFromPath(), mirror: window.self !== window.top } });
    socket.on('connect', () => { setState('Live'); catchUpLive(); });
    socket.on('disconnect', () => setState('Offline'));
    socket.on('connect_error', (e) => { setState('Offline'); if (e.message === 'unauthorized') { clearCachedSessions(); location.href = storeUrl(`/login?role=${roleFromPath()}`); } });
    LIVE_EVENTS.forEach((event) => socket.on(event, (data) => { announceLive(event, data); if(['dining.updated','tables.updated','order.created','order.updated','ticket.updated','pickup.updated'].includes(event)) window.dispatchEvent(new Event('dining.live')); window.dispatchEvent(new Event('rairock.live')); onEvent?.(event, data); }));
    return () => { socket.disconnect(); };
  }, [onEvent]);
  return state;
}
export function useToast() {
  const [toast, setToast] = useState('');
  const notify = useCallback((value: string) => { setToast(value); window.setTimeout(() => setToast(''), 4500); }, []);
  return { toast, notify };
}

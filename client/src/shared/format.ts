import type { Role } from './types';

// Building a formatter is slow (about a millisecond each on a tablet) and using one is not, so each is built once.
// A menu screen shows some 200 prices: building one per price made every tap on the till wait a third of a second.
const pesos = new Intl.NumberFormat('en-PH', { style: 'currency', currency: 'PHP' });
const threeDecimals = new Intl.NumberFormat('en-PH', { maximumFractionDigits: 3 });
const clock = new Intl.DateTimeFormat('en-PH', { timeZone: 'Asia/Manila', hour: 'numeric', minute: '2-digit' });
const longDay = new Intl.DateTimeFormat('en-PH', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
const manila = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Manila' });
const stamp = (format: Intl.DateTimeFormat, date: Date) => Number.isNaN(date.getTime()) ? 'Invalid Date' : format.format(date);
export const money = (cents = 0) => pesos.format(cents / 100);
export const peso = (amount = 0) => threeDecimals.format(amount);
export const time = (date?: string | null) => date ? stamp(clock, new Date(date)) : '—';
export const dateLabel = (date?: string) => date ? stamp(longDay, new Date(`${date.slice(0, 10)}T12:00:00`)) : '';
// The restaurant's own calendar day, whatever time zone the tablet is set to.
export const manilaDay = (date = new Date()) => stamp(manila, date);
export const rid = () => globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`;
export const roleName: Record<Role, string> = { pos: 'Cashier (POS)', waiter: 'Waiter', kitchen: 'Kitchen display', inventory: 'Inventory', admin: 'Admin panel' };
export function localDay(date = new Date()) { return `${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,'0')}-${String(date.getDate()).padStart(2,'0')}`; }
export function todayDate(){return localDay();}
export function shiftDate(date:string,days:number){const d=new Date(`${date}T12:00:00`);d.setDate(d.getDate()+days);return d.toISOString().slice(0,10);}

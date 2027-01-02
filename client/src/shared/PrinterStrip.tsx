import { useCallback, useEffect, useState } from 'react';
import { api } from './api';

// The two shared printers at a glance, on every tablet: which tablet each is connected to, and which printer.
// Green: a tablet holds it and its printer is linked. Amber: a tablet holds it but the printer isn't linked yet.
// Red: no tablet holds it, so the kitchen's slips print at the till.
export type PrinterKey = 'cashier' | 'kitchen';
export type PrinterHolder = { place: string; role: string; who: string | null; printer: string | null } | null;
export type PrinterHolders = Record<PrinterKey, PrinterHolder>;

const KEYS: PrinterKey[] = ['cashier', 'kitchen'];
const TITLE: Record<PrinterKey, string> = { cashier: 'Cashier', kitchen: 'Kitchen' };
const TABLET: Record<string, string> = { pos: 'Till', waiter: 'Waiter tablet', kitchen: 'Kitchen tablet', laptop: 'Laptop' };

// What a tablet calls its printer, for the strip: the linked printer's name, or how it prints without one.
export const printerLabel = (method: string, name: string | null) =>
  method === 'rawbt' ? 'RawBT app' : method === 'browser' ? 'Print screen' : name;

// Tells the server (and so every other tablet) that what this tablet holds has changed.
export const sharePrinters = () => window.dispatchEvent(new Event('printer.share'));

// Loads who holds each printer: again whenever a tablet takes or lets go of one, after the connection comes back, and
// every half minute for the laptop's printer, which comes and goes without a word.
export function usePrinterHolders() {
  const [holders, setHolders] = useState<PrinterHolders>({ cashier: null, kitchen: null });
  const load = useCallback(() => { void api<PrinterHolders>('/api/printers', { redirectOnUnauthorized: false, timeoutMs: 8000 }).then(setHolders).catch(() => {}); }, []);
  useEffect(() => {
    load(); window.addEventListener('printers.live', load);
    const timer = setInterval(load, 30_000);
    return () => { window.removeEventListener('printers.live', load); clearInterval(timer); };
  }, [load]);
  return holders;
}

// On a short screen there's no room for the strip: one button in the top bar with a dot for each printer instead.
export function PrinterDots({ holders, onOpen }: { holders: PrinterHolders; onOpen: () => void }) {
  const state = (k: PrinterKey) => !holders[k] ? 'off' : holders[k]!.printer ? 'on' : 'warn';
  const WORD = { on: 'linked', warn: 'not linked', off: 'not connected' };
  const text = `Printers: ${KEYS.map(k => `${TITLE[k]} ${WORD[state(k)]}`).join(', ')}`;
  return <button type="button" className="printer-dots" title={text} aria-label={text} onClick={onOpen}>{KEYS.map(k => <span key={k} className={`printer-chip-dot ${state(k)}`}><b>{TITLE[k][0]}</b><span className="pc-dot" aria-hidden="true" /></span>)}</button>;
}

export function PrinterStrip({ holders, here, onOpen }: { holders: PrinterHolders; here: PrinterKey[]; onOpen: () => void }) {
  return <div className="printer-strip" role="group" aria-label="Printers">
    {KEYS.map((k) => {
      const h = holders[k], mine = here.includes(k) && h?.role !== 'laptop';
      const state = !h ? 'off' : h.printer ? 'on' : 'warn';
      const where = !h ? (k === 'cashier' ? 'Not connected' : 'Not connected · prints at the till') : mine ? 'This tablet' : `${TABLET[h.role] ?? h.place}${h.who ? ` · ${h.who}` : ''}`;
      const printer = !h ? null : h.printer ?? 'printer not linked', text = `${TITLE[k]} printer: ${where}${printer ? ` · ${printer}` : ''}`;
      return <button type="button" key={k} className={`printer-chip ${state} ${mine ? 'mine' : ''}`} title={text} aria-label={text} onClick={onOpen}>
        <span className="pc-dot" aria-hidden="true" /><strong>{TITLE[k]}</strong><span className="pc-where">{where}</span>{printer && <span className="pc-name">{printer}</span>}
      </button>;
    })}
  </div>;
}

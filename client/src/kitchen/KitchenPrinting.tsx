import type { PreparationStation } from '../../../preparation.js';
import { useCallback, useEffect, useRef, useState } from 'react';
import { connectPrinter, encodeKitchenSlip, reconnectPrinter, sendToPrinter, type ReceiptData } from '../printing/escpos';
import { api } from '../shared/api';
import { storageKey } from '../shared/store';
import { Dialog } from '../shared/ui';

// One printout for the kitchen. The key changes when the order changes, so a changed order prints again.
export type KitchenSlip = ReceiptData & { key: string; changed_at?:string|null };
type Settings = { on: boolean; method: 'ble' | 'usb'; paper: '58' | '80'; cut: boolean; since?:string };
const DEFAULTS: Settings = { on: true, method: 'ble', paper: '58', cut: false };
// What has printed is remembered for a week, so a reload doesn't print it again.
const KEEP_MS = 7 * 86_400_000;
const settingsKey = (station:PreparationStation) => storageKey(`${station}Print`), printedKey = (station:PreparationStation) => storageKey(`${station}Printed`);
const pendingKey = (station:PreparationStation) => storageKey(`${station}PrintPending`);
type Attempt = { at: number; slip: KitchenSlip };
const pendingAttempts = (station:PreparationStation) => Object.fromEntries(Object.entries(read<Record<string, Attempt>>(pendingKey(station), {})).filter(([, a]) => Date.now() - a.at < KEEP_MS));
function read<T extends object>(key: string, fallback: T): T { try { return { ...fallback, ...JSON.parse(localStorage.getItem(key) ?? '{}') }; } catch { return fallback; } }
function write(key: string, value: unknown) { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* not remembered on this tablet */ } }

// Whether this tablet printed the order's ticket.
export const printedHere = (station:PreparationStation, orderId:number) => Object.keys(read<Record<string, number>>(printedKey(station), {})).some(k => k.startsWith(`order:${orderId}:`));

export type KitchenPrinting = ReturnType<typeof useKitchenPrinting>;

// The kitchen tablet's own receipt printer: every new ticket prints as it arrives (once the display has
// been started), and again marked "ORDER CHANGED" or "CANCELLED" when it changes. If the printer can't
// be reached, the tickets wait and the cook sees a banner to connect it and print them.
export function useKitchenPrinting(slips: KitchenSlip[], started: boolean, station:PreparationStation='kitchen') {
  const [settings, setSettings] = useState<Settings>(() => {
    const saved=read(settingsKey(station), DEFAULTS);
    if(saved.on&&!saved.since){saved.since=new Date().toISOString();write(settingsKey(station),saved);}
    return saved;
  });
  const [printer, setPrinter] = useState<string | null>(null), [failed, setFailed] = useState<{ slips: KitchenSlip[]; message: string } | null>(() => {
    const slips = Object.values(pendingAttempts(station)).map(a => a.slip);
    return slips.length ? { slips, message: 'A previous print was interrupted. Check the paper output before retrying.' } : null;
  }), [busy, setBusy] = useState(false);
  // When the laptop has this station's printer, it prints the tickets; this tablet doesn't print them again.
  const [laptop, setLaptop] = useState<string | null>(null);
  useEffect(() => {
    let stop = false;
    const look = () => api<{ available: boolean; name: string | null }>(`/api/kitchen/printer?station=${station}`, { redirectOnUnauthorized: false })
      .then(r => { if (!stop) setLaptop(r.available ? r.name ?? 'the laptop printer' : null); }).catch(() => {});
    void look(); const id = setInterval(look, 30000);
    return () => { stop = true; clearInterval(id); };
  }, [station]);
  const live = useRef(settings); live.current = settings;
  const printed = useRef<Record<string, number> | null>(null), tried = useRef(new Set<string>(Object.keys(pendingAttempts(station)))), queue = useRef<Promise<void>>(Promise.resolve());
  const pending = useRef(pendingAttempts(station));
  if (!printed.current) {
    const now = Date.now();
    printed.current = Object.fromEntries(Object.entries(read<Record<string, number>>(printedKey(station), {})).filter(([, at]) => now - at < KEEP_MS));
  }
  const markPrinted = (keys: string[]) => { for (const k of keys) { printed.current![k] = Date.now(); delete pending.current[k]; } write(printedKey(station), printed.current); write(pendingKey(station), pending.current); };

  // Prints run one after another: a Bluetooth printer takes one job at a time.
  const send = useCallback((batch: KitchenSlip[]) => {
    queue.current = queue.current.then(async () => {
      const s = live.current, options = { columns: s.paper === '58' ? 32 : 48, cut: s.cut, drawer: false };
      setBusy(true);
      const keys = new Set(batch.map((b) => b.key));
      try {
        for (const slip of batch) pending.current[slip.key] = { at: Date.now(), slip };
        // Record uncertain jobs before sending so a reload cannot silently print them twice.
        localStorage.setItem(pendingKey(station), JSON.stringify(pending.current));
        for (const slip of batch) {
          await sendToPrinter(s.method, encodeKitchenSlip(slip, options));
          markPrinted([slip.key]);
        }
        setPrinter(await reconnectPrinter(s.method).catch(() => null));
        setFailed((f) => f && (f.slips.some((x) => !keys.has(x.key)) ? { ...f, slips: f.slips.filter((x) => !keys.has(x.key)) } : null));
      } catch (e) {
        setFailed((f) => ({ slips: [...(f?.slips ?? []).filter((x) => !keys.has(x.key)), ...batch.filter(x => !printed.current![x.key])], message: (e as Error).message + ' Check for partial output before retrying.' }));
      } finally { setBusy(false); }
    });
    return queue.current;
  }, []);

  const signature = slips.map((s) => s.key).join('|');
  useEffect(() => {
    if (!started || !settings.on) return;
    // Mark what the laptop printed, so switching it off later doesn't print the backlog here.
    if (laptop) { markPrinted(slips.filter(s => !printed.current![s.key]).map(s => s.key)); return; }
    const fresh = slips.filter((s) => !printed.current![s.key] && !tried.current.has(s.key) && (!settings.since || (s.changed_at??s.created_at??'')>=settings.since));
    if (!fresh.length) return;
    fresh.forEach((s) => tried.current.add(s.key));
    void send(fresh);
  }, [signature, started, settings.on, settings.since, send, laptop]);

  // After a reload, finds the printer again without a tap where the browser allows it.
  const wake = useCallback(async () => { if (live.current.on) setPrinter(await reconnectPrinter(live.current.method)); }, []);
  const save = (change: Settings) => {
    let next=change;
    // Switching it on prints only what arrives from now on, not the tickets already on the screen.
    if (next.on && !live.current.on) {markPrinted(slips.map((s) => s.key));next={...next,since:new Date().toISOString()};}
    const lookAgain = next.on && (!live.current.on || next.method !== live.current.method);
    if (next.method !== live.current.method) setPrinter(null);
    live.current = next; setSettings(next); write(settingsKey(station), next);
    if (lookAgain) void wake();
  };
  useEffect(() => { void wake(); }, [wake]);
  // Must run from a tap: the browser asks which printer to use.
  const connect = async () => {
    setBusy(true);
    try { setPrinter(await connectPrinter(live.current.method)); if (failed) await send(failed.slips); }
    catch (e) { if ((e as Error).name !== 'NotFoundError') setFailed((f) => ({ slips: f?.slips ?? [], message: (e as Error).message })); }
    finally { setBusy(false); }
  };
  const test = () => send([{ key: `test:${Date.now()}`, label: '', preparation_station:station,table_name: 'Printer test', created_at: new Date().toISOString(), items: [{ qty: 1, name: 'The preparation printer works' }] }]).then(() => { /* a test isn't a ticket */ });
  const skip = () => { if (failed) markPrinted(failed.slips.map((s) => s.key)); setFailed(null); };
  return { station, settings, save, printer, failed, busy, connect, test, skip, wake, laptop };
}

// Shown above the tickets when printing is on but the printer needs a tap, or tickets didn't print.
export function KitchenPrintBanner({ printing, started }: { printing: KitchenPrinting; started: boolean }) {
  const { settings, printer, failed, busy, connect, skip, station, laptop } = printing;
  if (!settings.on || !started || laptop && !failed) return null;
  const waiting = failed?.slips.filter((s) => !s.key.startsWith('test:')).length ?? 0;
  if (!failed && printer) return null;
  return <div className="kp-banner" role="alert">
    <span>{failed ? `${waiting ? `${waiting} ${waiting === 1 ? 'ticket' : 'tickets'} didn’t print. ` : 'The test didn’t print. '}${failed.message}` : `The ${station} printer isn’t connected, so new tickets won’t print.`}</span>
    <div className="kp-banner-actions">
      <button className="btn primary small" disabled={busy} onClick={() => void connect()}>{waiting ? 'Connect printer & print' : 'Connect printer'}</button>
      {failed && <button className="btn ghost small" onClick={skip}>{waiting ? 'Don’t print them' : 'Dismiss'}</button>}
    </div>
  </div>;
}

export function KitchenPrinterSettings({ printing, onClose }: { printing: KitchenPrinting; onClose: () => void }) {
  const { settings, save, printer, busy, connect, test, failed, laptop } = printing;
  return <Dialog title="Kitchen printer" onClose={onClose}>
    {laptop && <p className="status" role="status">Tickets print automatically on the laptop printer “{laptop}”. This tablet doesn’t print them as well.</p>}
    <label className="check"><input type="checkbox" checked={settings.on} onChange={(e) => save({ ...settings, on: e.target.checked })} /> Print every new order as it arrives</label>
    <p className="hint">Each ticket prints once, with the table and what to prepare. A changed or cancelled order prints again, marked so. Tickets already on the screen when you switch this on don’t print.</p>
    <label>Printer type<select aria-label="Printer type" value={settings.method} onChange={(e) => save({ ...settings, method: e.target.value as Settings['method'] })}>
      <option value="ble">Bluetooth (Chrome)</option>
      <option value="usb">USB cable (Chrome)</option>
    </select></label>
    <p className="hint">{settings.method === 'ble' ? 'Prints straight from Chrome over Bluetooth, no app needed. Tap Connect and pick the printer. After a reload it reconnects by itself where Chrome allows; otherwise a banner asks you to connect.' : 'Plug the printer into the tablet with a USB OTG cable, tap Connect and choose it. Chrome remembers the printer.'} Needs the HTTPS address.</p>
    <div className="sheet-actions"><span className="hint">{printer ?? 'Not connected'}</span><button className="btn" disabled={busy} onClick={() => void connect()}>Connect</button></div>
    <label>Paper width<select value={settings.paper} onChange={(e) => save({ ...settings, paper: e.target.value as Settings['paper'] })}><option value="58">58 mm (32 characters)</option><option value="80">80 mm (48 characters)</option></select></label>
    <label className="check"><input type="checkbox" checked={settings.cut} onChange={(e) => save({ ...settings, cut: e.target.checked })} /> Cut the paper after each ticket (printers with a cutter)</label>
    {failed && <p className="status error" role="status">Last print failed: {failed.message}</p>}
    <div className="sheet-actions"><button className="btn ghost" onClick={() => void test()}>Print a test ticket</button><button className="btn primary" onClick={onClose}>Done</button></div>
  </Dialog>;
}

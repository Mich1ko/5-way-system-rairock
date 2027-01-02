import type { PreparationStation } from '../../../preparation.js';
import { useCallback, useEffect, useRef, useState } from 'react';
import { connectPrinter, encodeKitchenSlip, keepPrintersLinked, printerWaitingText, reconnectPrinter, sendToPrinter, type ReceiptData } from '../printing/escpos';
import { api } from '../shared/api';
import { storageKey } from '../shared/store';
import { Dialog } from '../shared/ui';
import { sharePrinters } from '../shared/PrinterStrip';

// One printout for the kitchen. The key changes when the order changes, so a changed order prints again.
export type KitchenSlip = ReceiptData & { key: string; changed_at?:string|null };
// `since`: when printing was switched on, by the tablet's clock until `server` says it was put to the server's.
type Settings = { on: boolean; method: 'ble' | 'usb'; paper: '58' | '80'; cut: boolean; since?:string; server?:boolean };
const DEFAULTS: Settings = { on: true, method: 'ble', paper: '58', cut: false };
// What has printed is remembered for a week, so a reload doesn't print it again.
const KEEP_MS = 7 * 86_400_000;
const settingsKey = (station:PreparationStation) => storageKey(`${station}Print`), printedKey = (station:PreparationStation) => storageKey(`${station}Printed`);
const pendingKey = (station:PreparationStation) => storageKey(`${station}PrintPending`), unreportedKey = (station:PreparationStation) => storageKey(`${station}PrintUnreported`);
type Attempt = { at: number; slip: KitchenSlip };
const pendingAttempts = (station:PreparationStation) => Object.fromEntries(Object.entries(read<Record<string, Attempt>>(pendingKey(station), {})).filter(([, a]) => Date.now() - a.at < KEEP_MS));
function read<T extends object>(key: string, fallback: T): T { try { return { ...fallback, ...JSON.parse(localStorage.getItem(key) ?? '{}') }; } catch { return fallback; } }
function write(key: string, value: unknown) { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* not remembered on this tablet */ } }

// Order ids start again when the owner resets the statistics, so a ticket is remembered by the order's own identifier too:
// otherwise the first orders after a reset would count as already printed.
export const orderKey = (o:{ id:number; client_id?:string }) => `order:${o.id}.${String(o.client_id ?? '').replace(/[^\w-]/g, '')}`;
// Whether this tablet printed the order's ticket, or may have: a print that broke off half way counts.
export const printedHere = (station:PreparationStation, order:{ id:number; client_id?:string }) => [printedKey(station), pendingKey(station)].some(key => Object.keys(read<Record<string, unknown>>(key, {})).some(k => k.startsWith(`${orderKey(order)}:`)));

export type KitchenPrinting = ReturnType<typeof useKitchenPrinting>;

// The till prints what this tablet's printer couldn't. False when no till is open to take them.
const handToTill = (batch: KitchenSlip[]) => api('/api/kitchen/takeover', { method: 'POST', body: { slips: batch.map(({ key, changed_at, ...slip }) => slip) }, redirectOnUnauthorized: false, timeoutMs: 20_000 }).then(() => true, () => false);
// A ticket that shows up here well after it was placed came while this tablet or the till was offline, and the
// till may have printed it on paper then. It still prints here, marked late, so the cook checks before making it twice.
const LATE_MS = 90_000;

// The kitchen tablet's own receipt printer: every new ticket prints as it arrives (once the display has
// been started), and again marked "ORDER CHANGED" or "CANCELLED" when it changes. If the printer can't
// be reached, the tickets wait and the cook sees a banner to connect it and print them.
// `loaded`: the tickets on the screen are the server's own list, not still on their way. `connected`: to the server.
export function useKitchenPrinting(slips: KitchenSlip[], started: boolean, station:PreparationStation='kitchen', loaded=true, connected=true) {
  const [settings, setSettings] = useState<Settings>(() => {
    const saved=read(settingsKey(station), DEFAULTS);
    if(saved.on&&!saved.since){saved.since=new Date().toISOString();write(settingsKey(station),saved);}
    return saved;
  });
  const [printer, setPrinter] = useState<string | null>(null), [failed, setFailed] = useState<{ slips: KitchenSlip[]; message: string } | null>(() => {
    const slips = Object.values(pendingAttempts(station)).map(a => a.slip);
    return slips.length ? { slips, message: 'A previous print was interrupted. Check the paper output before retrying.' } : null;
  }), [busy, setBusy] = useState(false);
  // How many tickets this tablet's printer couldn't print and the till printed instead.
  const [handed, setHanded] = useState<{ count: number; message: string } | null>(null);
  // When the laptop has this station's printer, it prints the tickets; this tablet doesn't print them again.
  const [laptop, setLaptop] = useState<string | null>(null), laptopNow = useRef<string | null>(null);
  // How far this tablet's clock is off the server's. The tickets carry the server's time, so `since` has to as well: with
  // the tablet's clock ahead, new tickets would look older than the moment printing was switched on, and never print.
  const clock = useRef<number | null>(null), live = useRef(settings); live.current = settings;
  const setClock = useCallback((now?: string) => {
    if (!now || !Number.isFinite(Date.parse(now))) return;
    clock.current = Date.parse(now) - Date.now();
    const { since, server } = live.current;
    if (!since || server) return;
    const next = { ...live.current, since: new Date(Date.parse(since) + clock.current - 5000).toISOString(), server: true };
    live.current = next; setSettings(next); write(settingsKey(station), next);
  }, [station]);
  const look = useCallback(() => api<{ available: boolean; name: string | null; now?: string }>(`/api/kitchen/printer?station=${station}`, { redirectOnUnauthorized: false, timeoutMs: 4000 })
    .then(r => { setClock(r.now); laptopNow.current = r.available ? r.name ?? 'the laptop printer' : null; setLaptop(laptopNow.current); return laptopNow.current; }).catch(() => laptopNow.current), [station, setClock]);
  // The other way round, the server hears what printed here, so the laptop doesn't print it again when it comes back.
  // What it hasn't heard yet is kept through a reload, and told as soon as the connection is back.
  const unreported = useRef<string[]>(Object.keys(read<Record<string, number>>(unreportedKey(station), {})));
  const keepUnreported = useCallback((keys: string[]) => { unreported.current = keys; write(unreportedKey(station), Object.fromEntries(keys.map(k => [k, 1]))); }, [station]);
  const report = useCallback(() => {
    const tickets = unreported.current.slice(0, 200);
    if (tickets.length) void api('/api/kitchen/printed', { method: 'POST', body: { station, tickets }, redirectOnUnauthorized: false, timeoutMs: 8000 })
      .then(() => keepUnreported(unreported.current.filter(k => !tickets.includes(k)))).catch(() => { /* told again with the next look */ });
  }, [station, keepUnreported]);
  useEffect(() => {
    const both = () => { void look(); report(); };
    both(); const id = setInterval(both, 30000);
    return () => clearInterval(id);
  }, [look, report, connected]);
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
          if (slip.key.startsWith('order:')) { keepUnreported([...unreported.current, slip.key]); report(); }
        }
        setPrinter(await reconnectPrinter(s.method).catch(() => null)); setHanded(null);
        setFailed((f) => f && (f.slips.some((x) => !keys.has(x.key)) ? { ...f, slips: f.slips.filter((x) => !keys.has(x.key)) } : null));
      } catch (e) {
        const left = batch.filter(x => !printed.current![x.key]), message = (e as Error).message;
        if (left.length && !left[0].key.startsWith('test:') && await handToTill(left)) {
          markPrinted(left.map(x => x.key));
          // The laptop hears about these too, so it doesn't print them again when it comes back.
          keepUnreported([...unreported.current, ...left.filter(x => x.key.startsWith('order:')).map(x => x.key)]); report();
          setHanded((h) => ({ count: (h?.count ?? 0) + left.length, message }));
          setFailed((f) => f && (f.slips.some((x) => !keys.has(x.key)) ? { ...f, slips: f.slips.filter((x) => !keys.has(x.key)) } : null));
        } else setFailed((f) => ({ slips: [...(f?.slips ?? []).filter((x) => !keys.has(x.key)), ...left], message: message + ' Check for partial output before retrying.' }));
      } finally { setBusy(false); }
    });
    return queue.current;
  }, [report, station]);

  const signature = slips.map((s) => s.key).join('|');
  useEffect(() => {
    if (!started || !settings.on) return;
    const fresh = slips.filter((s) => !printed.current![s.key] && !tried.current.has(s.key));
    if (!fresh.length) return;
    fresh.forEach((s) => tried.current.add(s.key));
    // Asked again for every ticket: the laptop may have come or gone since the last look, and only one of them prints.
    void look().then((name) => {
      // Mark what the laptop prints, so switching it off later doesn't print the backlog here.
      if (name) return markPrinted(fresh.map((s) => s.key));
      const { on, since } = live.current, due = on ? fresh.filter((s) => !since || (s.changed_at ?? s.created_at ?? '') >= since) : [];
      const now = Date.now() + (clock.current ?? 0);
      if (due.length) void send(due.map((s) => !s.banner && now - Date.parse(s.created_at ?? '') > LATE_MS ? { ...s, late: true } : s));
    });
  }, [signature, started, settings.on, settings.since, send, look]);
  // The laptop took over: it prints what still waited for this tablet's printer.
  useEffect(() => {
    if (!laptop || !failed) return;
    markPrinted(failed.slips.filter((s) => !s.key.startsWith('test:')).map((s) => s.key)); setFailed(null);
  }, [laptop, failed]);

  // Tickets that waited for the printer while the kitchen finished, changed or voided them no longer need printing:
  // connecting it later must not send the cooks an hour of old orders.
  useEffect(() => {
    if (!loaded || !failed) return;
    const current = new Set(slips.map(s => s.key));
    const old = failed.slips.filter(s => /^(order|table):/.test(s.key) && !/:(void|removed:\d+)$/.test(s.key) && !current.has(s.key));
    if (!old.length) return;
    for (const s of old) delete pending.current[s.key];
    write(pendingKey(station), pending.current);
    const left = failed.slips.filter(s => !old.includes(s));
    setFailed(left.length ? { ...failed, slips: left } : null);
  }, [signature, loaded, failed, station]);

  // After a reload, finds the printer again without a tap where the browser allows it.
  const wake = useCallback(async () => { if (live.current.on) setPrinter(await reconnectPrinter(live.current.method)); }, []);
  const save = (change: Settings) => {
    let next=change;
    // Switching it on prints only what arrives from now on, not the tickets already on the screen.
    if (next.on && !live.current.on) {markPrinted(slips.map((s) => s.key));next={...next,since:new Date(Date.now()+(clock.current??0)).toISOString(),server:clock.current!=null};}
    const lookAgain = next.on && (!live.current.on || next.method !== live.current.method);
    if (next.method !== live.current.method) setPrinter(null);
    live.current = next; setSettings(next); write(settingsKey(station), next);
    if (lookAgain) void wake();
  };
  useEffect(() => { void wake(); }, [wake]);
  // Keeps the printer linked with no tap: after a reload, a dropped link, or the Wi-Fi going off.
  useEffect(() => keepPrintersLinked(() => live.current.on ? [[live.current.method, 'receipt']] : [], (_, name) => setPrinter(name)), []);
  // Must run from a tap: the browser asks which printer to use.
  const connect = async () => {
    setBusy(true);
    try { setPrinter(await connectPrinter(live.current.method)); if (failed) await send(failed.slips); }
    catch (e) { if ((e as Error).name !== 'NotFoundError') setFailed((f) => ({ slips: f?.slips ?? [], message: (e as Error).message })); }
    finally { setBusy(false); }
  };
  const test = () => send([{ key: `test:${Date.now()}`, label: '', preparation_station:station,table_name: 'Printer test', created_at: new Date().toISOString(), items: [{ qty: 1, name: 'The preparation printer works' }] }]).then(() => { /* a test isn't a ticket */ });
  const skip = () => { if (failed) markPrinted(failed.slips.map((s) => s.key)); setFailed(null); setHanded(null); };
  // Asked by the server before the till decides on paper slips: a tablet that isn't printing leaves them to the till.
  const status = () => ({ prints: live.current.on && started });
  // While it prints, this tablet holds the kitchen printer for every tablet. Not when the laptop has it.
  const holding = settings.on && started && !laptop;
  const share = () => holding ? { holds: ['kitchen'], names: { kitchen: printer } } : null;
  useEffect(() => { sharePrinters(); }, [holding, printer]);
  // Another tablet prints on this printer. An order's own slip is skipped: its ticket is on this screen and prints by itself.
  const takeover = async ({ slips, shared }: { slips?: any[]; shared?: boolean }) => {
    if (!shared || !holding || !slips?.length) return false;
    for (const [n, s] of slips.entries()) if (!Number.isInteger(s.id)) void send([{ ...s, key: `${s.test ? 'test' : 'now'}:${Date.now()}:${n}`, preparation_station: station }]);
    return true;
  };
  return { station, settings, save, printer, failed, handed, status, holding, share, takeover, busy, connect, test, skip, wake, laptop };
}

// Shown above the tickets when printing is on but the printer needs a tap, or tickets didn't print.
export function KitchenPrintBanner({ printing, started }: { printing: KitchenPrinting; started: boolean }) {
  const { settings, printer, failed, handed, busy, connect, skip, station, laptop } = printing;
  if (!settings.on || !started || laptop && !failed) return null;
  const waiting = failed?.slips.filter((s) => !s.key.startsWith('test:')).length ?? 0;
  if (!failed && !handed && printer) return null;
  return <div className="kp-banner" role="alert">
    <span>{failed ? `${waiting ? `${waiting} ${waiting === 1 ? 'ticket' : 'tickets'} didn’t print, and no till could print ${waiting === 1 ? 'it' : 'them'} either. ` : 'The test didn’t print. '}${failed.message}`
      : handed ? `${handed.count} ${handed.count === 1 ? 'ticket' : 'tickets'} couldn’t print here, so the till printed ${handed.count === 1 ? 'it' : 'them'}. ${handed.message}`
      : `The ${station} printer isn’t connected, so new tickets print at the till instead.`}</span>
    <div className="kp-banner-actions">
      <button className="btn primary small" data-connects-printer disabled={busy} onClick={() => void connect()}>{waiting ? 'Connect printer & print' : 'Connect printer'}</button>
      {(failed || handed) && <button className="btn ghost small" onClick={skip}>{waiting ? 'Don’t print them' : 'Dismiss'}</button>}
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
    <div className="sheet-actions"><span className="hint">{printer ?? printerWaitingText(settings.method)}</span><button className="btn" data-connects-printer disabled={busy} onClick={() => void connect()}>Connect</button></div>
    <label>Paper width<select value={settings.paper} onChange={(e) => save({ ...settings, paper: e.target.value as Settings['paper'] })}><option value="58">58 mm (32 characters)</option><option value="80">80 mm (48 characters)</option></select></label>
    <label className="check"><input type="checkbox" checked={settings.cut} onChange={(e) => save({ ...settings, cut: e.target.checked })} /> Cut the paper after each ticket (printers with a cutter)</label>
    {failed && <p className="status error" role="status">Last print failed: {failed.message}</p>}
    <div className="sheet-actions"><button className="btn ghost" onClick={() => void test()}>Print a test ticket</button><button className="btn primary" onClick={onClose}>Done</button></div>
  </Dialog>;
}

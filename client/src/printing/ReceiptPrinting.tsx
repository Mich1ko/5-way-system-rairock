import { PREP_STATIONS, stationItems, ticketRevisionField, type PreparationStation } from '../../../preparation.js';
import { Fragment, useEffect, useRef, useState } from 'react';
import { api } from '../shared/api';
import { storageKey, STORE_NAME } from '../shared/store';
import { money, time } from '../shared/format';
import { paymentLabel } from '../shared/payment';
import { Dialog } from '../shared/ui';
import { portionLabel } from '../../../sale-portions.js';
import { HouseSlip } from '../pos/House';
import { receiptLogo } from './logo';
import { BIR_NOTICE } from './escpos';
import { kitchenChange, TELL_KITCHEN } from './kitchen-change';
import { printerLabel, sharePrinters, type PrinterHolders, type PrinterKey } from '../shared/PrinterStrip';
import { bleSettings, saveBleSettings, bleChannels, shortUuid, lastBleReport, connectPrinter,
  reconnectPrinter, connectedPrinter, keepPrintersLinked, printerWaitingText, encodeReceipt, encodeHouseOrder, encodeKitchenSlip, joinPrints, tearOff, sendToPrinter, type PrintMethod } from './escpos';

type Method = 'auto' | 'browser' | 'usb' | 'ble' | 'rawbt';
type StationPrinter = { available: boolean; name: string | null; failed: number; error: string | null };
type ServerPrinters = { available: boolean; online: boolean; name: string | null; stations?: Partial<Record<PreparationStation, StationPrinter>> };
type Problem = { id: number; order: any; parts: Parts; message: string };
const pause = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));
type Parts = { receipt: boolean; slip: boolean; slipStations?:PreparationStation[] };
// Where a station's slips print from this tablet: with the receipt, on a printer of the station's own linked here, or
// on the one another tablet holds.
type SlipPrinter = 'receipt' | 'ble' | 'usb' | 'shared';
const linkedHere = (p: SlipPrinter) => p === 'ble' || p === 'usb';
const get = (key: string, fallback: string) => { try { return localStorage.getItem(storageKey(key)) ?? fallback; } catch { return fallback; } };
const remember = (key: string, value: string) => { try { localStorage.setItem(storageKey(key), value); } catch {} };
const label = (o: any) => String(o.receipt_label ?? (o.receipt_no == null ? '' : o.station === 'barista' ? `B-${String(o.receipt_no).padStart(4, '0')}` : o.receipt_no));
const kitchenLines = (o:any,station:PreparationStation='kitchen') => stationItems(o,station);
const discount = (o: any) => { try { const stored=JSON.parse(o.discount_json ?? 'null');return stored?.table_discount??stored; } catch { return null; } };

export function useReceiptPrinting({ ready, config, notify, onReceipt, waiter = false }: {
  waiter?: boolean; ready: boolean; config: any; notify: (s: string) => void; onReceipt: (o: any) => void;
}) {
  const [method, setMethod] = useState<Method>(() => get('printerMode', 'auto') as Method);
  const [paper, setPaper] = useState(() => get('paper', '80'));
  const [autoPrint, setAutoPrint] = useState(() => get('autoPrint', 'false') === 'true');
  const [slip, setSlip] = useState(() => get('kitchenSlip', 'auto'));
  const [logo, setLogo] = useState(() => get('printLogo', 'true') === 'true');
  const [cut, setCut] = useState(() => get('printCut', 'false') === 'true');
  const [drawer, setDrawer] = useState(() => get('openDrawer', 'false') === 'true');
  const [server, setServer] = useState<ServerPrinters | null>(null);
  const [printer, setPrinter] = useState<string | null>(null), [jobs, setJobs] = useState(0), busy = jobs > 0;
  // Prints that failed, oldest first: each waits for the cashier, whatever prints after it.
  const [problems, setProblems] = useState<Problem[]>([]), problemId = useRef(0);
  const [sheet, setSheet] = useState<{ order: any; parts: Parts } | null>(null); // on the device's own print screen
  const [ble, setBle] = useState(bleSettings), [reportTick, setReportTick] = useState(0);
  // A waiter's tablet keeps its own choice, apart from the till's on the same device, and uses the shared printer by default.
  const slipKey = (s: PreparationStation) => `${waiter ? 'waiter.' : ''}slipPrinter.${s}`;
  const [slipPrinter, setSlipPrinter] = useState<Record<PreparationStation, SlipPrinter>>(() => ({ kitchen: get(slipKey('kitchen'), waiter ? 'shared' : 'receipt') as SlipPrinter }));
  const [slipPrinterName, setSlipPrinterName] = useState<Record<PreparationStation, string | null>>({ kitchen: null });
  // Prints run one after another in the order they were asked for; none is dropped because the printer is busy.
  const queue = useRef<Promise<unknown>>(Promise.resolve()), waiting = useRef(new Map<string, Promise<boolean>>()), sheetClosed = useRef<Promise<unknown>>(Promise.resolve());
  const refreshServer = () => api<ServerPrinters>('/api/pos/printer').then(setServer).catch(() => {});
  // Kept current so the cashier hears about a Kitchen ticket that didn't print on the laptop.
  useEffect(() => { if (!ready) return; void refreshServer(); const id = setInterval(() => void refreshServer(), 15000); return () => clearInterval(id); }, [ready]);
  // A saved order's tickets print on the station's own laptop printer; the till doesn't print them too.
  // The last look can be 15 seconds old, so the server is asked again before a slip is left to the laptop.
  async function notOnLaptop(o: any): Promise<PreparationStation[]> {
    const wanted = PREP_STATIONS.filter(s => stationItems(o, s).length > 0);
    if (o.offline || !wanted.some(s => server?.stations?.[s]?.available)) return wanted;
    const now = await api<ServerPrinters>('/api/pos/printer', { redirectOnUnauthorized: false, timeoutMs: 5000 }).catch(() => null);
    if (now) setServer(now);
    return wanted.filter(s => !now?.stations?.[s]?.available);
  }
  async function stationPrint(station: PreparationStation, action: 'retry' | 'dismiss') {
    try { await api(`/api/pos/station-print/${station}/${action}`, { method: 'POST' }); } catch (e) { notify((e as Error).message); }
    void refreshServer();
  }
  // Keeps the main printer and the kitchen's own printer linked with no tap, Wi-Fi or not.
  useEffect(() => keepPrintersLinked(() => [[method as PrintMethod, 'receipt'], ...PREP_STATIONS.filter(s => linkedHere(slipPrinter[s])).map(s => [slipPrinter[s] as PrintMethod, s] as [PrintMethod, PreparationStation])],
    (slot, name) => slot === 'receipt' ? setPrinter(name) : setSlipPrinterName(n => n[slot] === name ? n : { ...n, [slot]: name }), notify), [method, slipPrinter]);
  // What this tablet holds for the others, and the printer linked for each: the till always has the cashier's, and
  // any tablet can have the kitchen's. A laptop printer that's offline counts as not linked.
  const holds: PrinterKey[] = [...(waiter ? [] : ['cashier' as const]), ...PREP_STATIONS.filter(s => linkedHere(slipPrinter[s]))];
  const names: Partial<Record<PrinterKey, string | null>> = {
    cashier: method === 'auto' ? server?.available ? server.online ? server.name ?? 'Laptop printer' : null : 'Print screen' : printerLabel(method, printer),
    kitchen: slipPrinterName.kitchen };
  const shared = JSON.stringify([holds, names]);
  useEffect(() => { sharePrinters(); }, [shared]);
  const share = () => ({ holds, names });
  const save = (key: string, value: string) => remember(key, value);
  async function missingSlips(o:any):Promise<PreparationStation[]> {
    // A waiter's tablet prints no slips: the server hands them to the till.
    if(waiter||o.test||o.status==='paid'&&o.ordered_at||slip==='never')return [];
    const required=await notOnLaptop(o);
    return !required.length||slip==='always'||o.offline?required:withoutScreen(required);
  }
  async function withoutScreen(required:PreparationStation[]):Promise<PreparationStation[]> {
    try{const counts=await api('/api/pos/kitchen-screens',{redirectOnUnauthorized:false,timeoutMs:5000});return required.filter(s=>(counts.stations?.[s]??(s==='kitchen'?counts.screens:0))===0);}catch{return required;}
  }
  async function needsSlip(o:any){return (await missingSlips(o)).length>0;}
  // An order was edited or cancelled: the kitchen's own screen or printer shows it, or a slip marked ORDER CHANGED or
  // CANCELLED prints here. Resolves to what the person at this tablet should know.
  async function tellKitchen(before:any,after:any):Promise<string> {
    const change=kitchenChange(before,after);if(!change)return '';
    const away=await notOnLaptop(change),unseen=away.length?await withoutScreen(away):[];
    const slipStations=slip==='always'?away:slip==='never'?[]:unseen;
    if(slipStations.length)void send(change,{receipt:false,slip:true,slipStations});
    if(!unseen.length)return change.banner==='CANCELLED'?'The kitchen is told.':'The kitchen sees the change.';
    return slipStations.length?`A kitchen slip marked ${change.banner} is printing. Take it to the kitchen.`:TELL_KITCHEN;
  }
  // Resolves to true once the print was handed over. The same print asked for again while it still waits (a double tap) is one print.
  function send(order: any, selected: Parts, forceBrowser = false): Promise<boolean> {
    const key = JSON.stringify([{ ...order, created_at: undefined }, selected, forceBrowser]), already = waiting.current.get(key);
    if (already) return already;
    setJobs(n => n + 1);
    const started = queue.current.then(() => run(order, selected, forceBrowser)).finally(() => { waiting.current.delete(key); setJobs(n => n - 1); setReportTick(t => t + 1); });
    queue.current = started.catch(() => {});
    const done = started.then(job => job.done);
    waiting.current.set(key, done);
    return done;
  }
  // The laptop prints when its turn comes, which can take a while: this follows it without holding up the next print.
  async function follow(jobId: string) {
    for (const until = Date.now() + 150_000; Date.now() < until;) {
      await pause(2000);
      let job: any;
      try { job = await api(`/api/pos/print/${jobId}`, { timeoutMs: 10_000 }); } catch (e) { if ((e as { status?: number }).status) throw e; continue; } // wifi gone for a moment: ask again
      if (job.status === 'submitted') return;
      if (['failed', 'unknown', 'expired'].includes(job.status)) throw new Error('Printing was not confirmed. Check the laptop and printer before retrying.');
    }
    throw new Error('Printing is still pending. Check the laptop and printer before retrying.');
  }
  // The kitchen's own printer hears that this order's slip came out here, so a screen that connects later prints it as a
  // copy. Not after this device's own print screen, where nobody knows what was printed.
  function slipOut(order: any, stations: PreparationStation[]) {
    if (!Number.isInteger(order.id) || order.offline || order.test || order.reprint) return;
    for (const s of stations.filter(s => kitchenLines(order, s).length > 0)) void api('/api/pos/slip-printed', { method: 'POST', body: { id: order.id, revision: order[ticketRevisionField(s)] ?? 0, cancelled: order.banner === 'CANCELLED' }, redirectOnUnauthorized: false, timeoutMs: 8000 }).catch(() => { /* it prints there without the mark */ });
  }
  async function run(order: any, selected: Parts, forceBrowser: boolean): Promise<{ done: boolean | Promise<boolean> }> {
    const failed = (e: unknown) => { const id = ++problemId.current; setProblems(list => [...list, { id, order, parts: selected, message: (e as Error).message }]); return false; };
    try {
      await sheetClosed.current; // the page the device is still printing from stays as it is
      // A slip about a changed order isn't the last receipt, and what the till says about the change stays on screen.
      const printed = (text: string) => { if (!order.banner && !order.handed) notify(text); };
      if (!order.banner && !order.handed) onReceipt(order);
      const options = { columns: paper === '58' ? 32 : 48, cut, drawer: false };
      const shared = discount(order);
      const data = { ...order, unpaid:order.unpaid||order.status==='open', shared_discount:shared?.kind==='shared', label: label(order), discount_label: shared?.kind==='shared'?`${shared.label}: ${shared.seniors+shared.pwd}/${shared.diners} diners`:shared?.label,
        items: (order.items ?? []).map((i: any) => ({ ...i, name: portionLabel(i) })) };
      const slipBytes = (station: PreparationStation) => encodeKitchenSlip({ ...data, preparation_station: station, items: kitchenLines(order, station).map((i: any) => ({ ...i, name: portionLabel(i) })) }, options);
      // A station with a printer of its own on this tablet gets its slip there. If that printer can't print,
      // the slip comes off the main printer with the rest instead.
      if (selected.slip && !forceBrowser) {
        const wanted = (selected.slipStations ?? PREP_STATIONS).filter(s => kitchenLines(order, s).length > 0), moved: PreparationStation[] = [];
        // A slip another tablet handed over already went round the shared printer: it comes off the main one here.
        const own = (s: PreparationStation) => slipPrinter[s] === 'receipt' || order.handed && slipPrinter[s] === 'shared';
        for (const s of wanted.filter(s => !own(s))) {
          try {
            if (slipPrinter[s] === 'shared') {
              const slip = { id: order.id, kitchen_ticket_revision: order[ticketRevisionField(s)], test: order.test, label: label(order), table_name: order.table_name ?? null, guests: order.guests ?? null,
                created_at: order.created_at, banner: order.banner, items: kitchenLines(order, s).map((i: any) => ({ qty: i.qty, name: portionLabel(i), note: i.note || null })) };
              const { ok } = await api<{ ok: boolean }>('/api/printers/print', { method: 'POST', body: { printer: s, slips: [slip] }, redirectOnUnauthorized: false, timeoutMs: 30_000 });
              if (!ok) throw new Error('not printed');
            } else { await sendToPrinter(slipPrinter[s] as PrintMethod, slipBytes(s), s); slipOut(order, [s]); }
          } catch { moved.push(s); }
        }
        if (moved.length) notify(`The ${moved.join(' and ')} printer didn’t print · ${moved.length > 1 ? 'those slips' : 'its slip'} printed on the main printer instead`);
        const rest = wanted.filter(s => own(s) || moved.includes(s));
        selected = { ...selected, slip: rest.length > 0, slipStations: rest };
        if (!selected.receipt && !selected.slip) return { done: true };
      }

      if (forceBrowser || method === 'browser' || (method === 'auto' && !server?.available)) {
        // Allow React to mount the selected receipt/slip before opening the print screen.
        const page = { order, parts: selected };
        setSheet(page);
        await Promise.race([pause(500), new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))]);
        // Chrome on Android returns at once and reads the page a moment later; a computer waits here until it's closed.
        sheetClosed.current = Promise.race([new Promise<void>(resolve => window.addEventListener('afterprint', () => resolve(), { once: true })), pause(3000)]);
        void sheetClosed.current.then(() => setSheet(now => now === page ? null : now)); // back to the last receipt
        window.print(); order.onPrinted?.(); return { done: true };
      }
      if (method === 'auto') {
        const result = await api('/api/pos/print', { method: 'POST', body: { ...order, printParts: selected }, timeoutMs: 45_000 });
        // `slips`: the ones that were really in it. A station's own laptop printer prints its tickets by itself.
        const handedOver = () => { printed('Sent to the Windows print queue'); slipOut(order, result.slips ?? []); order.onPrinted?.(); return true; };
        if (!result.queued) return { done: handedOver() };
        printed('Receipt queued for the laptop printer');
        return { done: follow(result.jobId).then(handedOver, failed) };
      } else {
        // The drawer opens only for a cash payment just taken, never for a bill, order copy, reprint or test.
        const cashTaken = order.status === 'paid' && !order.reprint && !order.test && (order.cash_tendered_cents ?? 0) > 0;
        const settings = { name: STORE_NAME, ...config,
          logo: logo && selected.receipt ? await receiptLogo('/rairock/brand/logo-receipt.webp', paper === '58' ? 384 : 576) : null };
        const documents = [];
        if (selected.receipt) documents.push(order.house ? encodeHouseOrder({ ...data, store: config?.name ?? STORE_NAME }, options) : encodeReceipt(data, settings, { ...options, drawer: drawer && cashTaken }));
        if(selected.slip)for(const station of selected.slipStations??PREP_STATIONS){if(kitchenLines(order,station).length){if(documents.length&&!cut)documents.push(tearOff(options));documents.push(slipBytes(station));}}
        await sendToPrinter(method as PrintMethod, joinPrints(...documents));
        // RawBT prints in an app of its own, which doesn't say whether it did.
        if (selected.slip && method !== 'rawbt') slipOut(order, selected.slipStations ?? PREP_STATIONS);
        printed(method === 'rawbt' ? 'Sent to RawBT' : 'Print data sent to the printer');
      }
      order.onPrinted?.(); return { done: true };
    } catch (e) { return { done: failed(e) }; }
  }
  // A kitchen tablet whose printer couldn't print, or a waiter's tablet, hands its slips here and this till prints them.
  // Answered at once, so the server doesn't give the same slips to a second till while this one is still printing.
  // `shared`: this tablet holds the kitchen printer, and another tablet prints on it.
  async function takeover({ slips, shared }: { slips?: any[]; shared?: boolean }) {
    if (!slips?.length) return false;
    const orders = slips.map(s => ({ ...s, handed: true, receipt_label: s.label || undefined, items: s.items.map((i: any) => ({ ...i, sends_to_kitchen: 1, prep_station: 'kitchen' })) }));
    if (shared) {
      if (!linkedHere(slipPrinter.kitchen)) return false;
      // Answered once it printed: if this printer can't, the slip goes to the till instead of waiting here.
      const options = { columns: paper === '58' ? 32 : 48, cut, drawer: false };
      try { for (const o of orders) { await sendToPrinter(slipPrinter.kitchen as PrintMethod, encodeKitchenSlip({ ...o, preparation_station: 'kitchen' }, options), 'kitchen'); slipOut(o, ['kitchen']); } } catch { return false; }
      notify(`Printed ${slips[0].table_name ?? 'an order'}’s kitchen slip here`);
      return true;
    }
    if (waiter || slip === 'never') return false;
    for (const o of orders) void send(o, { receipt: false, slip: true, slipStations: ['kitchen'] });
    notify(`${slips.length === 1 ? 'A kitchen slip' : `${slips.length} kitchen slips`} from another tablet · printing here. Take ${slips.length === 1 ? 'it' : 'them'} to the kitchen.`);
    return true;
  }
  const dismissProblem = (id: number) => setProblems(list => list.filter(p => p.id !== id));
  const retryProblem = (p: Problem, forceBrowser = false) => { dismissProblem(p.id); void send(p.order, p.parts, forceBrowser); };
  async function print(order: any, reprint = false, customer = true) {
    const slipStations = reprint?[]:await missingSlips(order);
    const selected = { receipt: customer, slip: slipStations.length>0, slipStations };
    if (!selected.receipt && !selected.slip) return;
    await send({ ...order, reprint }, selected);
  }
  // From the printer-problem window: pick the printer again (Chrome needs this tap), then print.
  async function reconnectAndPrint(p: Problem) {
    try { setPrinter(await connectPrinter(method as PrintMethod)); dismissProblem(p.id); void send(p.order, p.parts); }
    catch (e) { if ((e as Error).name !== 'NotFoundError') notify((e as Error).message); }
  }
  const connect = async () => { try { setPrinter(await connectPrinter(method as PrintMethod)); setReportTick(t => t + 1); } catch (e) { notify((e as Error).message); } };
  function chooseSlipPrinter(s: PreparationStation, m: SlipPrinter) {
    setSlipPrinter(v => ({ ...v, [s]: m })); save(slipKey(s), m);
    setSlipPrinterName(n => ({ ...n, [s]: linkedHere(m) ? connectedPrinter(m as PrintMethod, s) : null }));
  }
  async function connectSlip(s: PreparationStation) {
    if (!linkedHere(slipPrinter[s])) return;
    try { const name = await connectPrinter(slipPrinter[s] as PrintMethod, s); setSlipPrinterName(n => ({ ...n, [s]: name })); notify(`Connected: ${name}`); }
    catch (e) { if ((e as Error).name !== 'NotFoundError') notify((e as Error).message); }
  }
  const testSlip = (s: PreparationStation) => void send({ test: true, station: s, created_at: new Date().toISOString(), items: [{ name: `The ${s} printer works`, qty: 1, unit_price_cents: 0, prep_station: s }] }, { receipt: false, slip: true, slipStations: [s] });
  return { method, setMethod, paper, setPaper, autoPrint, setAutoPrint, slip, setSlip, logo, setLogo, cut, setCut, drawer, setDrawer,
    waiter, holds, share, slipPrinter, slipPrinterName, chooseSlipPrinter, connectSlip, testSlip,
    server, stationPrint, printer, busy, problems, dismissProblem, retryProblem, reconnectAndPrint, takeover, sheet, ble, setBle, reportTick, save, needsSlip, tellKitchen, print, send, connect };
}

// Where the kitchen printer is, in words.
const kitchenPrinterIs = (holders: PrinterHolders) => { const h = holders.kitchen;
  return h ? `On ${h.place}${h.who ? ` (${h.who})` : ''} · ${h.printer ?? 'printer not linked yet'} · shared with every tablet.` : 'Not connected on any tablet yet, so its slips print at the till.'; };

export function ReceiptPrinterSettings({ printing: p, holders, station, onClose }: { printing: ReturnType<typeof useReceiptPrinting>; holders: PrinterHolders; station: string; onClose: () => void }) {
  const report = lastBleReport;
  return <Dialog title="Printers" className="printers-sheet" onClose={onClose}>
    <div className="printer-columns"><div className="printer-col">
    <label>Printer type<select aria-label="Print method" value={p.method} onChange={e => { p.setMethod(e.target.value as Method); p.save('printerMode', e.target.value); }}>
      <option value="auto">Windows printer helper (laptop printer)</option><option value="browser">This device’s print screen</option>
      <option value="rawbt">ESC/POS via RawBT app (USB or Bluetooth)</option><option value="usb">ESC/POS over USB cable (Chrome)</option><option value="ble">ESC/POS over Bluetooth LE (Chrome)</option>
    </select></label>
    <p className="hint">{p.method === 'auto' ? p.server?.available ? `${p.server.name} · ${p.server.online ? 'helper online' : 'helper offline'}. Orders print on the laptop’s Windows printer.` : 'No Windows printer configured. Opens this device’s print screen.' : p.method === 'rawbt' ? 'Install RawBT from the Play Store, pair or plug in the printer there, then print a test order. Works with most 58 mm printers over USB or Bluetooth.' : p.method === 'usb' ? 'Plug the printer into the tablet with a USB OTG cable, tap Connect and choose it. Needs the HTTPS address. Chrome remembers the printer.' : p.method === 'ble' ? 'Prints straight from Chrome over Bluetooth, no app needed. Tap Connect and pick the printer. After a reload it reconnects by itself where Chrome allows; otherwise the next print asks you to connect.' : 'Orders print through this device’s own printing system.'}</p>
    {(p.method === 'ble' || p.method === 'usb') && <div className="sheet-actions"><span className="hint">{p.printer ?? printerWaitingText(p.method as PrintMethod)}</span><button className="btn" data-connects-printer disabled={p.busy} onClick={() => void p.connect()}>Connect</button></div>}
    {p.method === 'ble' && bleChannels().length > 0 && <p className="hint ble-details">Printer channels: {bleChannels().map((c, i) => `${i + 1}) ${shortUuid(c.service)}/${shortUuid(c.characteristic)} (${[c.write && 'with response', c.noResponse && 'without response'].filter(Boolean).join(' & ')})`).join(' · ')}</p>}
    {p.method === 'ble' && <details><summary>Not printing? Bluetooth settings</summary>
      <label>Piece size<select value={p.ble.size} onChange={e => { const next = { ...p.ble, size: e.target.value === 'auto' ? 'auto' as const : Number(e.target.value) }; p.setBle(next); saveBleSettings(next); }}><option value="auto">Automatic</option>{[20, 100, 180, 244].map(n => <option key={n} value={n}>{n} bytes</option>)}</select></label>
      <label>Write type<select value={p.ble.write} onChange={e => { const next = { ...p.ble, write: e.target.value as typeof p.ble.write }; p.setBle(next); saveBleSettings(next); }}><option value="auto">Automatic</option><option value="response">With response</option><option value="no-response">Without response</option></select></label>
      <label>Printer channel<select value={p.ble.channel} onChange={e => { const next = { ...p.ble, channel: e.target.value }; p.setBle(next); saveBleSettings(next); }}><option value="auto">Automatic</option>{bleChannels().map((c, i) => <option key={c.characteristic} value={c.characteristic}>{i + 1}: {shortUuid(c.service)}/{shortUuid(c.characteristic)}</option>)}</select></label>
      {report && <p className="hint" role="status">Last print: {report.ok ? 'sent' : 'failed'} · channel {report.channelNo} of {report.channels} ({report.channel}) · {report.bytes} bytes in {report.pieces} pieces of {report.size} · write {report.write || '—'} · this channel accepts {report.canWrite}{report.tries > 1 ? ` · ${report.tries} tries` : ''}{report.error ? ` · ${report.error}` : ''}</p>}
    </details>}
    <label>Paper width<select aria-label="Paper width" value={p.paper} onChange={e => { p.setPaper(e.target.value); p.save('paper', e.target.value); }}><option value="58">58 mm (32 characters)</option><option value="80">80 mm (48 characters)</option></select></label>
    {['usb', 'ble', 'rawbt'].includes(p.method) && <><label className="check"><input type="checkbox" checked={p.cut} onChange={e => { p.setCut(e.target.checked); p.save('printCut', String(e.target.checked)); }} /> Cut the paper after each order (printers with a cutter)</label>
      <label className="check"><input type="checkbox" checked={p.drawer} onChange={e => { p.setDrawer(e.target.checked); p.save('openDrawer', String(e.target.checked)); }} /> Open the cash drawer after a cash payment (drawer plugged into the printer)</label></>}
    <label className="check"><input type="checkbox" checked={p.logo} onChange={e => { p.setLogo(e.target.checked); p.save('printLogo', String(e.target.checked)); }} /> Print the RaiRock logo on orders</label>
    <label className="check"><input type="checkbox" checked={p.autoPrint} onChange={e => { p.setAutoPrint(e.target.checked); p.save('autoPrint', String(e.target.checked)); }} /> Print the order after every counter sale</label>
    </div><div className="printer-col">
    <label>Kitchen slips<select aria-label="Kitchen slip" value={p.slip} onChange={e => { p.setSlip(e.target.value); p.save('kitchenSlip', e.target.value); }}><option value="auto">Only when the kitchen screen isn’t connected</option><option value="always">After every sale</option><option value="never">Never</option></select></label>
    <p className="hint">The food goes on a kitchen slip, printed after the customer’s copy: tear it off and take it to the kitchen. Drinks are not on it; the waiter serves them.</p>
    {PREP_STATIONS.map(s => p.server?.stations?.[s]?.available
      ? <p className="hint" key={s}>Kitchen slips print on the laptop printer {p.server.stations[s]!.name} by themselves.</p>
      : <Fragment key={s}><label>Kitchen slips print on<select aria-label="Kitchen slips print on" value={p.slipPrinter[s]} onChange={e => p.chooseSlipPrinter(s, e.target.value as SlipPrinter)}>{!p.waiter && <option value="receipt">The main printer</option>}<option value="shared">The kitchen printer on another tablet (shared)</option><option value="ble">A printer of its own, on this tablet · Bluetooth</option><option value="usb">A printer of its own, on this tablet · USB cable</option></select></label>
        {p.slipPrinter[s] !== 'receipt' && <div className="sheet-actions"><span className="hint">{linkedHere(p.slipPrinter[s]) ? p.slipPrinterName[s] ?? printerWaitingText(p.slipPrinter[s] as PrintMethod, s) : kitchenPrinterIs(holders)}</span>{linkedHere(p.slipPrinter[s]) && <button className="btn" data-connects-printer disabled={p.busy} onClick={() => void p.connectSlip(s)}>Connect</button>}<button className="btn ghost" disabled={p.busy} onClick={() => p.testSlip(s)}>Print a test slip</button></div>}</Fragment>)}
    <p className="hint">The restaurant has two printers, the cashier’s and the kitchen’s. Each is connected to one tablet, and the others print on it through that tablet. If the kitchen printer can’t print, its slips come off the till’s main printer instead.</p>
    </div></div>
    <div className="sheet-actions"><button className="btn ghost" disabled={p.busy} onClick={() => void p.print({ test: true, station, created_at: new Date().toISOString(), items: [{ name: 'Test item', qty: 1, unit_price_cents: 10000 }], total_cents: 10000 })}>Print a test order</button><button className="btn primary" onClick={onClose}>Done</button></div>
  </Dialog>;
}

// A Kitchen ticket the laptop couldn't print: the order is on the station screen either way.
export function StationPrintAlert({ printing: p }: { printing: ReturnType<typeof useReceiptPrinting> }) {
  const failed = PREP_STATIONS.flatMap(s => { const st = p.server?.stations?.[s]; return st?.failed ? [{ station: s, ...st }] : []; });
  if (!failed.length) return null;
  return <>{failed.map(f => <div className="kp-banner" role="alert" key={f.station}>
    <span>{f.failed} {f.station} {f.failed === 1 ? 'ticket' : 'tickets'} didn’t print on {f.name ?? `the ${f.station} printer`}. {f.error ?? ''} Check the printer for partial output before retrying.</span>
    <div className="kp-banner-actions"><button className="btn primary small" onClick={() => void p.stationPrint(f.station, 'retry')}>Retry</button><button className="btn ghost small" onClick={() => void p.stationPrint(f.station, 'dismiss')}>Don’t print</button></div>
  </div>)}</>;
}

export function PrintProblem({ printing: p }: { printing: ReturnType<typeof useReceiptPrinting> }) {
  const problem = p.problems[0];
  if (!problem) return null;
  const { order } = problem, name = [label(order) && `#${label(order)}`, order.table_name].filter(Boolean).join(' · '), more = p.problems.length - 1;
  return <Dialog title="Printing needs attention" onClose={() => p.dismissProblem(problem.id)}>{name && <p><strong>{name}</strong></p>}<p role="alert">{problem.message}</p><p>The sale is saved. {problem.parts.slip ? 'The kitchen slip still needs printing. ' : ''}Switch the printer on if it’s off, then connect it. Check it for partial output before a manual reprint.</p>{p.method === 'ble' && lastBleReport && <p className="hint ble-details">Bluetooth details: {lastBleReport.printer} · channel {lastBleReport.channelNo} of {lastBleReport.channels} ({lastBleReport.channel}) · {lastBleReport.pieces} of {Math.ceil(lastBleReport.bytes / lastBleReport.size)} pieces sent ({lastBleReport.size} bytes each, write {lastBleReport.write || '—'}) · {lastBleReport.tries} {lastBleReport.tries === 1 ? 'try' : 'tries'} · this channel accepts {lastBleReport.canWrite}</p>}{more > 0 && <p className="hint">{more} more print{more === 1 ? '' : 's'} to check after this one.</p>}<div className="sheet-actions"><button className="btn" onClick={() => p.retryProblem(problem, true)}>Use browser print screen</button><button className="btn primary" onClick={() => p.retryProblem(problem)}>Retry print</button>{(p.method === 'ble' || p.method === 'usb') && <button className="btn primary" data-connects-printer onClick={() => void p.reconnectAndPrint(problem)}>Connect printer &amp; print</button>}<button className="btn ghost" onClick={() => p.dismissProblem(problem.id)}>Close</button></div></Dialog>;
}

export function BrowserReceipt({ sheet, config, paper, logo }: { sheet: { order: any; parts: Parts } | null; config: any; paper: string; logo: boolean }) {
  if (!sheet) return null;
  const { order: o, parts } = sheet;
  if (o.house) return <div className="print-receipt" data-paper={paper}><HouseSlip o={o} storeName={config?.name ?? STORE_NAME}/></div>;
  const d = discount(o);
  return <div className="print-receipt" data-paper={paper}>{parts.receipt && <>
    {logo && <img className="r-logo" src="/rairock/brand/logo-receipt.webp" alt="" />}<div className="r-center r-name">{config?.name ?? STORE_NAME}</div>
    {config?.title && <div className="r-center">{config.title}</div>}{config?.header?.map((s: string) => <div className="r-center" key={s}>{s}</div>)}<hr className="r-double" />
    {o.test && <div className="r-center">TEST ONLY — NOT A SALE</div>}{o.offline && <div>Saved offline · provisional receipt</div>}{o.reprint && <div>REPRINT</div>}
    {o.heading&&<div className="r-center"><strong>{o.heading}</strong></div>}{!o.heading&&(o.status==='open'||o.unpaid)&&<div className="r-center"><strong>CASHIER ORDER COPY — UNPAID</strong></div>}
    <div className="r-row"><strong>Order #{label(o) || 'pending'}</strong><span>{time(o.created_at)}</span></div>
    {o.table_name && <div>{o.table_name}{o.guests ? ` · ${o.guests} guests` : ''}</div>}{o.staff_name && <div>Served by {o.staff_name}</div>}<hr />
    {o.items?.map((i: any, n: number) => <div className="r-item" key={n}><div className="r-row"><span>{i.qty} × {portionLabel(i)}</span><span>{money(i.qty * i.unit_price_cents)}</span></div>{i.qty > 1 && <div className="r-each">{money(i.unit_price_cents)} each</div>}{i.note && <div className="r-note">Note: {i.note}</div>}{d?.kind==='shared'&&i.discount_eligible_qty===0&&<div>Full price - excluded from shared discount</div>}</div>)}<hr />
    {(o.discount_cents > 0 || o.tax_cents > 0) && <div className="r-row"><span>Subtotal</span><span>{money(o.subtotal_cents)}</span></div>}
    {o.discount_cents > 0 && <><div className="r-row"><span>Discount {d?.label}</span><span>−{money(o.discount_cents)}</span></div>{d?.reason && <div>{d.reason}</div>}{d?.kind==='shared'&&<div>{d.seniors+d.pwd} of {d.diners} diners at {d.value/100}%</div>}</>}
    {o.tax_cents > 0 && <div className="r-row"><span>Tax</span><span>{money(o.tax_cents)}</span></div>}
    <div className="r-row r-total"><strong>TOTAL</strong><strong>{money(o.total_cents)}</strong></div>{o.cash_tendered_cents != null && <><div className="r-row"><span>Cash</span><span>{money(o.cash_tendered_cents)}</span></div><div className="r-row"><span>Change</span><span>{money(o.change_cents)}</span></div></>}{o.cash_tendered_cents == null && o.payment_method && o.payment_method !== 'cash' && <><div className="r-row"><span>Paid by</span><span>{paymentLabel(o.payment_method)}</span></div>{o.payment_reference && <div className="r-row"><span>Ref</span><span>{o.payment_reference}</span></div>}</>}
    <hr className="r-double" />{config?.footer?.map((s: string) => <div className="r-center" key={s}>{s}</div>)}{!o.test && <div className="r-bir">{BIR_NOTICE}</div>}
  </>}{parts.slip && (parts.slipStations??PREP_STATIONS).filter(station=>kitchenLines(o,station).length>0).map((station,n)=><div className="r-slip" key={station} data-station={station}>{(parts.receipt||n>0)&&<div className="r-tear">- - - - tear here - - - -</div>}<div className="r-center">{STORE_NAME}</div><div className="r-center r-banner">KITCHEN ORDER</div>{o.banner&&<div className="r-center r-slip-table">*** {o.banner} ***</div>}<div className="r-center r-slip-table">{o.table_name??'Takeout'}</div><div>Order #{label(o)||'pending'} - {time(o.created_at)}</div>{o.offline&&<div>PROVISIONAL - SAVED OFFLINE</div>}{o.reprint&&<div>REPRINT</div>}{o.late&&<div><strong>LATE - check for a till slip</strong></div>}<hr/>{kitchenLines(o,station).map((i:any,n:number)=><div className="r-slip-line" key={n}>{i.qty} x {portionLabel(i)}{i.note&&<div className="r-note">Note: {i.note}</div>}</div>)}<hr/></div>)}</div>;
}

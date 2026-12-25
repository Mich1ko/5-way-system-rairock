import { PREP_STATIONS, stationItems, type PreparationStation } from '../../../preparation.js';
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
import { bleSettings, saveBleSettings, bleChannels, shortUuid, lastBleReport, connectPrinter,
  reconnectPrinter, connectedPrinter, encodeReceipt, encodeHouseOrder, encodeKitchenSlip, joinPrints, tearOff, sendToPrinter, type PrintMethod } from './escpos';

type Method = 'auto' | 'browser' | 'usb' | 'ble' | 'rawbt';
type StationPrinter = { available: boolean; name: string | null; failed: number; error: string | null };
type ServerPrinters = { available: boolean; online: boolean; name: string | null; stations?: Partial<Record<PreparationStation, StationPrinter>> };
type Parts = { receipt: boolean; slip: boolean; slipStations?:PreparationStation[] };
// Where a station's slips print from this tablet: with the receipt, or on a printer of the station's own.
type SlipPrinter = 'receipt' | 'ble' | 'usb';
const get = (key: string, fallback: string) => { try { return localStorage.getItem(storageKey(key)) ?? fallback; } catch { return fallback; } };
const remember = (key: string, value: string) => { try { localStorage.setItem(storageKey(key), value); } catch {} };
const label = (o: any) => String(o.receipt_label ?? (o.receipt_no == null ? '' : o.station === 'barista' ? `B-${String(o.receipt_no).padStart(4, '0')}` : o.receipt_no));
const kitchenLines = (o:any,station:PreparationStation='kitchen') => stationItems(o,station);
const discount = (o: any) => { try { const stored=JSON.parse(o.discount_json ?? 'null');return stored?.table_discount??stored; } catch { return null; } };

export function useReceiptPrinting({ ready, config, notify, onReceipt }: {
  ready: boolean; config: any; notify: (s: string) => void; onReceipt: (o: any) => void;
}) {
  const [method, setMethod] = useState<Method>(() => get('printerMode', 'auto') as Method);
  const [paper, setPaper] = useState(() => get('paper', '80'));
  const [autoPrint, setAutoPrint] = useState(() => get('autoPrint', 'false') === 'true');
  const [slip, setSlip] = useState(() => get('kitchenSlip', 'auto'));
  const [logo, setLogo] = useState(() => get('printLogo', 'true') === 'true');
  const [cut, setCut] = useState(() => get('printCut', 'false') === 'true');
  const [drawer, setDrawer] = useState(() => get('openDrawer', 'false') === 'true');
  const [server, setServer] = useState<ServerPrinters | null>(null);
  const [printer, setPrinter] = useState<string | null>(null), [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<{ order: any; parts: Parts; message: string } | null>(null);
  const [parts, setParts] = useState<Parts>({ receipt: true, slip: false });
  const [ble, setBle] = useState(bleSettings), [reportTick, setReportTick] = useState(0);
  const [slipPrinter, setSlipPrinter] = useState<Record<PreparationStation, SlipPrinter>>(() => ({ kitchen: get('slipPrinter.kitchen', 'receipt') as SlipPrinter }));
  const [slipPrinterName, setSlipPrinterName] = useState<Record<PreparationStation, string | null>>({ kitchen: null });
  const printing = useRef(false);
  useEffect(() => { for (const s of PREP_STATIONS) if (slipPrinter[s] !== 'receipt') void reconnectPrinter(slipPrinter[s] as PrintMethod, s).then(name => setSlipPrinterName(n => ({ ...n, [s]: name }))).catch(() => {}); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const refreshServer = () => api<ServerPrinters>('/api/pos/printer').then(setServer).catch(() => {});
  // Kept current so the cashier hears about a Kitchen ticket that didn't print on the laptop.
  useEffect(() => { if (!ready) return; void refreshServer(); const id = setInterval(() => void refreshServer(), 15000); return () => clearInterval(id); }, [ready]);
  // A saved order's tickets print on the station's own laptop printer; the till doesn't print them too.
  const laptopStation = (o: any, s: PreparationStation) => !o.offline && !!server?.stations?.[s]?.available;
  async function stationPrint(station: PreparationStation, action: 'retry' | 'dismiss') {
    try { await api(`/api/pos/station-print/${station}/${action}`, { method: 'POST' }); } catch (e) { notify((e as Error).message); }
    void refreshServer();
  }
  useEffect(() => { if (method === 'usb' || method === 'ble') void reconnectPrinter(method).then(setPrinter).catch(() => {}); }, [method]);
  const save = (key: string, value: string) => remember(key, value);
  async function missingSlips(o:any):Promise<PreparationStation[]> {
    if(o.test||o.status==='paid'&&o.ordered_at||slip==='never')return [];
    const required=PREP_STATIONS.filter(s=>stationItems(o,s).length>0&&!laptopStation(o,s));
    if(!required.length||slip==='always'||o.offline)return required;
    try{const counts=await api('/api/pos/kitchen-screens',{redirectOnUnauthorized:false});return required.filter(s=>(counts.stations?.[s]??(s==='kitchen'?counts.screens:0))===0);}catch{return required;}
  }
  async function needsSlip(o:any){return (await missingSlips(o)).length>0;}
  // Resolves to true once the print was handed over.
  async function send(order: any, selected: Parts, forceBrowser = false): Promise<boolean> {
    if (printing.current) return false;
    printing.current = true; setBusy(true); setProblem(null); onReceipt(order);
    try {
      const options = { columns: paper === '58' ? 32 : 48, cut, drawer: false };
      const shared = discount(order);
      const data = { ...order, unpaid:order.unpaid||order.status==='open', shared_discount:shared?.kind==='shared', label: label(order), discount_label: shared?.kind==='shared'?`${shared.label}: ${shared.seniors+shared.pwd}/${shared.diners} diners`:shared?.label,
        items: (order.items ?? []).map((i: any) => ({ ...i, name: portionLabel(i) })) };
      const slipBytes = (station: PreparationStation) => encodeKitchenSlip({ ...data, preparation_station: station, items: kitchenLines(order, station).map((i: any) => ({ ...i, name: portionLabel(i) })) }, options);
      // A station with a printer of its own on this tablet gets its slip there. If that printer can't print,
      // the slip comes off the main printer with the rest instead.
      if (selected.slip && !forceBrowser) {
        const wanted = (selected.slipStations ?? PREP_STATIONS).filter(s => kitchenLines(order, s).length > 0), moved: PreparationStation[] = [];
        for (const s of wanted.filter(s => slipPrinter[s] !== 'receipt')) { try { await sendToPrinter(slipPrinter[s] as PrintMethod, slipBytes(s), s); } catch { moved.push(s); } }
        if (moved.length) notify(`The ${moved.join(' and ')} printer didn’t print · ${moved.length > 1 ? 'those slips' : 'its slip'} printed on the main printer instead`);
        const rest = wanted.filter(s => slipPrinter[s] === 'receipt' || moved.includes(s));
        selected = { ...selected, slip: rest.length > 0, slipStations: rest };
        if (!selected.receipt && !selected.slip) return true;
      }
      setParts(selected);
      if (forceBrowser || method === 'browser' || (method === 'auto' && !server?.available)) {
        // Allow React to mount the selected receipt/slip before opening the print screen.
        await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
        window.print(); order.onPrinted?.(); return true;
      }
      if (method === 'auto') {
        const result = await api('/api/pos/print', { method: 'POST', body: { ...order, printParts: selected } });
        if (result.queued) {
          notify('Receipt queued for the laptop printer');
          let submitted = false;
          for (let attempt = 0; attempt < 30; attempt++) {
            await new Promise(resolve => setTimeout(resolve, 2000));
            const job = await api(`/api/pos/print/${result.jobId}`);
            if (job.status === 'submitted') { submitted = true; break; }
            if (['failed', 'unknown', 'expired'].includes(job.status)) throw new Error('Printing was not confirmed. Check the laptop and printer before retrying.');
          }
          if (!submitted) throw new Error('Printing is still pending. Check the laptop and printer before retrying.');
        }
        notify('Sent to the Windows print queue');
      } else {
        // The drawer opens only for a cash payment just taken, never for a bill, order copy, reprint or test.
        const cashTaken = order.status === 'paid' && !order.reprint && !order.test && (order.cash_tendered_cents ?? 0) > 0;
        const settings = { name: STORE_NAME, ...config,
          logo: logo && selected.receipt ? await receiptLogo('/rairock/brand/logo-receipt.webp', paper === '58' ? 384 : 576) : null };
        const documents = [];
        if (selected.receipt) documents.push(order.house ? encodeHouseOrder({ ...data, store: config?.name ?? STORE_NAME }, options) : encodeReceipt(data, settings, { ...options, drawer: drawer && cashTaken }));
        if(selected.slip)for(const station of selected.slipStations??PREP_STATIONS){if(kitchenLines(order,station).length){if(documents.length&&!cut)documents.push(tearOff(options));documents.push(slipBytes(station));}}
        await sendToPrinter(method as PrintMethod, joinPrints(...documents));
        notify(method === 'rawbt' ? 'Sent to RawBT' : 'Print data sent to the printer');
      }
      order.onPrinted?.(); return true;
    } catch (e) { setProblem({ order, parts: selected, message: (e as Error).message }); return false; }
    finally { printing.current = false; setBusy(false); setReportTick(t => t + 1); setParts({ receipt: true, slip: false }); }
  }
  async function print(order: any, reprint = false, customer = true) {
    const slipStations = reprint?[]:await missingSlips(order);
    const selected = { receipt: customer, slip: slipStations.length>0, slipStations };
    if (!selected.receipt && !selected.slip) return;
    await send({ ...order, reprint }, selected);
  }
  const connect = async () => { try { setPrinter(await connectPrinter(method as PrintMethod)); setReportTick(t => t + 1); } catch (e) { notify((e as Error).message); } };
  function chooseSlipPrinter(s: PreparationStation, m: SlipPrinter) {
    setSlipPrinter(v => ({ ...v, [s]: m })); save(`slipPrinter.${s}`, m);
    setSlipPrinterName(n => ({ ...n, [s]: m === 'receipt' ? null : connectedPrinter(m, s) }));
  }
  async function connectSlip(s: PreparationStation) {
    if (slipPrinter[s] === 'receipt') return;
    try { const name = await connectPrinter(slipPrinter[s] as PrintMethod, s); setSlipPrinterName(n => ({ ...n, [s]: name })); notify(`Connected: ${name}`); }
    catch (e) { if ((e as Error).name !== 'NotFoundError') notify((e as Error).message); }
  }
  const testSlip = (s: PreparationStation) => void send({ test: true, station: s, created_at: new Date().toISOString(), items: [{ name: `The ${s} printer works`, qty: 1, unit_price_cents: 0, prep_station: s }] }, { receipt: false, slip: true, slipStations: [s] });
  return { method, setMethod, paper, setPaper, autoPrint, setAutoPrint, slip, setSlip, logo, setLogo, cut, setCut, drawer, setDrawer,
    slipPrinter, slipPrinterName, chooseSlipPrinter, connectSlip, testSlip,
    server, stationPrint, printer, busy, problem, setProblem, parts, ble, setBle, reportTick, save, needsSlip, print, send, connect };
}

export function ReceiptPrinterSettings({ printing: p, station, onClose }: { printing: ReturnType<typeof useReceiptPrinting>; station: string; onClose: () => void }) {
  const report = lastBleReport;
  return <Dialog title="Printers" className="printers-sheet" onClose={onClose}>
    <div className="printer-columns"><div className="printer-col">
    <label>Printer type<select aria-label="Print method" value={p.method} onChange={e => { p.setMethod(e.target.value as Method); p.save('printerMode', e.target.value); }}>
      <option value="auto">Windows printer helper (laptop printer)</option><option value="browser">This device’s print screen</option>
      <option value="rawbt">ESC/POS via RawBT app (USB or Bluetooth)</option><option value="usb">ESC/POS over USB cable (Chrome)</option><option value="ble">ESC/POS over Bluetooth LE (Chrome)</option>
    </select></label>
    <p className="hint">{p.method === 'auto' ? p.server?.available ? `${p.server.name} · ${p.server.online ? 'helper online' : 'helper offline'}. Orders print on the laptop’s Windows printer.` : 'No Windows printer configured. Opens this device’s print screen.' : p.method === 'rawbt' ? 'Install RawBT from the Play Store, pair or plug in the printer there, then print a test order. Works with most 58 mm printers over USB or Bluetooth.' : p.method === 'usb' ? 'Plug the printer into the tablet with a USB OTG cable, tap Connect and choose it. Needs the HTTPS address. Chrome remembers the printer.' : p.method === 'ble' ? 'Prints straight from Chrome over Bluetooth, no app needed. Tap Connect and pick the printer. After a reload it reconnects by itself where Chrome allows; otherwise the next print asks you to connect.' : 'Orders print through this device’s own printing system.'}</p>
    {(p.method === 'ble' || p.method === 'usb') && <div className="sheet-actions"><span className="hint">{p.printer ?? 'Not connected'}</span><button className="btn" disabled={p.busy} onClick={() => void p.connect()}>Connect</button></div>}
    {p.method === 'ble' && <details><summary>Not printing? Bluetooth settings</summary>
      <label>Piece size<select value={p.ble.size} onChange={e => { const next = { ...p.ble, size: e.target.value === 'auto' ? 'auto' as const : Number(e.target.value) }; p.setBle(next); saveBleSettings(next); }}><option value="auto">Automatic</option>{[20, 100, 180, 244].map(n => <option key={n} value={n}>{n} bytes</option>)}</select></label>
      <label>Write type<select value={p.ble.write} onChange={e => { const next = { ...p.ble, write: e.target.value as typeof p.ble.write }; p.setBle(next); saveBleSettings(next); }}><option value="auto">Automatic</option><option value="response">With response</option><option value="no-response">Without response</option></select></label>
      <label>Printer channel<select value={p.ble.channel} onChange={e => { const next = { ...p.ble, channel: e.target.value }; p.setBle(next); saveBleSettings(next); }}><option value="auto">Automatic</option>{bleChannels().map((c, i) => <option key={c.characteristic} value={c.characteristic}>{i + 1}: {shortUuid(c.service)}/{shortUuid(c.characteristic)}</option>)}</select></label>
      {report && <p className="hint" role="status">Last print: {report.ok ? 'sent' : 'failed'} · {report.pieces} pieces of {report.size} bytes · channel {report.channelNo}/{report.channels} · {report.write} {report.error}</p>}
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
      : <Fragment key={s}><label>Kitchen slips print on<select aria-label="Kitchen slips print on" value={p.slipPrinter[s]} onChange={e => p.chooseSlipPrinter(s, e.target.value as SlipPrinter)}><option value="receipt">The main printer</option><option value="ble">A printer of its own · Bluetooth</option><option value="usb">A printer of its own · USB cable</option></select></label>
        {p.slipPrinter[s] !== 'receipt' && <div className="sheet-actions"><span className="hint">{p.slipPrinterName[s] ?? 'Not connected'}</span><button className="btn" disabled={p.busy} onClick={() => void p.connectSlip(s)}>Connect</button><button className="btn ghost" disabled={p.busy} onClick={() => p.testSlip(s)}>Print a test slip</button></div>}</Fragment>)}
    <p className="hint">Optional: the kitchen slips can have a printer of their own, so this tablet uses up to two printers. If it can’t print, the slip comes off the main printer instead.</p>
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
  const problem = p.problem;
  if (!problem) return null;
  return <Dialog title="Printing needs attention" onClose={() => p.setProblem(null)}><p role="alert">{problem.message}</p><p>The sale is saved. Check the printer for partial output before a manual reprint.</p><div className="sheet-actions"><button className="btn" onClick={() => void p.send(problem.order, problem.parts, true)}>Use browser print screen</button><button className="btn primary" onClick={() => void p.send(problem.order, problem.parts)}>Retry print</button><button className="btn ghost" onClick={() => p.setProblem(null)}>Close</button></div></Dialog>;
}

export function BrowserReceipt({ order: o, config, paper, logo, parts }: { order: any; config: any; paper: string; logo: boolean; parts: Parts }) {
  if (!o) return null;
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
  </>}{parts.slip && (parts.slipStations??PREP_STATIONS).filter(station=>kitchenLines(o,station).length>0).map((station,n)=><div className="r-slip" key={station} data-station={station}>{(parts.receipt||n>0)&&<div className="r-tear">- - - - tear here - - - -</div>}<div className="r-center">{STORE_NAME}</div><div className="r-center r-banner">KITCHEN ORDER</div><div className="r-center r-slip-table">{o.table_name??'Takeout'}</div><div>Order #{label(o)||'pending'} - {time(o.created_at)}</div>{o.offline&&<div>PROVISIONAL - SAVED OFFLINE</div>}{o.reprint&&<div>REPRINT</div>}<hr/>{kitchenLines(o,station).map((i:any,n:number)=><div className="r-slip-line" key={n}>{i.qty} x {portionLabel(i)}{i.note&&<div className="r-note">Note: {i.note}</div>}</div>)}<hr/></div>)}</div>;
}

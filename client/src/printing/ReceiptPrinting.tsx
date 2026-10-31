import { PREP_STATIONS, stationItems, type PreparationStation } from '../../../preparation.js';
import { useEffect, useRef, useState } from 'react';
import { api } from '../shared/api';
import { storageKey, STORE_NAME } from '../shared/store';
import { money, time } from '../shared/format';
import { Dialog } from '../shared/ui';
import { portionLabel } from '../../../sale-portions.js';
import { receiptLogo } from './logo';
import { bleSettings, saveBleSettings, bleChannels, shortUuid, lastBleReport, connectPrinter,
  reconnectPrinter, encodeReceipt, encodeKitchenSlip, joinPrints, tearOff, sendToPrinter, type PrintMethod } from './escpos';

type Method = 'auto' | 'browser' | 'usb' | 'ble' | 'rawbt';
type Parts = { receipt: boolean; slip: boolean; slipStations?:PreparationStation[] };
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
  const [server, setServer] = useState<{ available: boolean; online: boolean; name: string | null } | null>(null);
  const [printer, setPrinter] = useState<string | null>(null), [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<{ order: any; parts: Parts; message: string } | null>(null);
  const [parts, setParts] = useState<Parts>({ receipt: true, slip: false });
  const [ble, setBle] = useState(bleSettings), [reportTick, setReportTick] = useState(0);
  const printing = useRef(false);
  useEffect(() => { if (ready) void api('/api/pos/printer').then(setServer).catch(() => {}); }, [ready]);
  useEffect(() => { if (method === 'usb' || method === 'ble') void reconnectPrinter(method).then(setPrinter).catch(() => {}); }, [method]);
  const save = (key: string, value: string) => remember(key, value);
  async function missingSlips(o:any):Promise<PreparationStation[]> {
    if(o.test||o.status==='paid'&&o.ordered_at||slip==='never')return [];
    const required=PREP_STATIONS.filter(s=>stationItems(o,s).length>0);
    if(slip==='always'||o.offline)return required;
    try{const counts=await api('/api/pos/kitchen-screens',{redirectOnUnauthorized:false});return required.filter(s=>(counts.stations?.[s]??(s==='kitchen'?counts.screens:0))===0);}catch{return required;}
  }
  async function needsSlip(o:any){return (await missingSlips(o)).length>0;}
  async function send(order: any, selected: Parts, forceBrowser = false) {
    if (printing.current) return;
    printing.current = true; setBusy(true); setProblem(null); onReceipt(order); setParts(selected);
    try {
      if (forceBrowser || method === 'browser' || (method === 'auto' && !server?.available)) {
        // Allow React to mount the selected receipt/slip before opening the print screen.
        await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
        window.print(); return;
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
        const options = { columns: paper === '58' ? 32 : 48, cut, drawer: false };
        const shared = discount(order);
        const data = { ...order, unpaid:order.unpaid||order.status==='open', shared_discount:shared?.kind==='shared', label: label(order), discount_label: shared?.kind==='shared'?`${shared.label}: ${shared.seniors+shared.pwd}/${shared.diners} diners`:shared?.label,
          items: (order.items ?? []).map((i: any) => ({ ...i, name: portionLabel(i) })) };
        const settings = { name: STORE_NAME, ...config,
          logo: logo && selected.receipt ? await receiptLogo('/rairock/brand/logo.png', paper === '58' ? 384 : 576) : null };
        const documents = [];
        if (selected.receipt) documents.push(encodeReceipt(data, settings, options));
        if(selected.slip)for(const station of selected.slipStations??PREP_STATIONS){const items=kitchenLines(order,station);if(items.length){if(documents.length&&!cut)documents.push(tearOff(options));documents.push(encodeKitchenSlip({...data,preparation_station:station,items:items.map((i:any)=>({...i,name:portionLabel(i)}))},options));}}
        await sendToPrinter(method as PrintMethod, joinPrints(...documents));
        notify(method === 'rawbt' ? 'Sent to RawBT' : 'Print data sent to the printer');
      }
    } catch (e) { setProblem({ order, parts: selected, message: (e as Error).message }); }
    finally { printing.current = false; setBusy(false); setReportTick(t => t + 1); setParts({ receipt: true, slip: false }); }
  }
  async function print(order: any, reprint = false, customer = true) {
    const slipStations = reprint?[]:await missingSlips(order);
    const selected = { receipt: customer, slip: slipStations.length>0, slipStations };
    if (!selected.receipt && !selected.slip) return;
    await send({ ...order, reprint }, selected);
  }
  const connect = async () => { try { setPrinter(await connectPrinter(method as PrintMethod)); setReportTick(t => t + 1); } catch (e) { notify((e as Error).message); } };
  return { method, setMethod, paper, setPaper, autoPrint, setAutoPrint, slip, setSlip, logo, setLogo, cut, setCut,
    server, printer, busy, problem, setProblem, parts, ble, setBle, reportTick, save, needsSlip, print, send, connect };
}

export function ReceiptPrinterSettings({ printing: p, station, onClose }: { printing: ReturnType<typeof useReceiptPrinting>; station: string; onClose: () => void }) {
  const report = lastBleReport;
  return <Dialog title="Receipt printer" onClose={onClose}>
    <label>Print method<select aria-label="Print method" value={p.method} onChange={e => { p.setMethod(e.target.value as Method); p.save('printerMode', e.target.value); }}>
      <option value="auto">Windows printer helper / automatic</option><option value="browser">Browser print screen</option>
      <option value="ble">Bluetooth LE (Chrome)</option><option value="usb">USB cable (Chrome)</option><option value="rawbt">RawBT (Android)</option>
    </select></label>
    <p className="hint">{p.method === 'auto' ? p.server?.available ? `${p.server.name} · ${p.server.online ? 'helper online' : 'helper offline'}` : 'No Windows printer configured. Opens the browser print screen.' : p.method === 'ble' ? 'Connect a Bluetooth LE printer from Chrome on HTTPS or localhost. Classic Bluetooth printers can use the Windows helper or RawBT.' : p.method === 'usb' ? 'Connect a printer with USB OTG in Chrome on HTTPS or localhost.' : p.method === 'rawbt' ? 'Choose and configure your printer in the RawBT Android app.' : 'Uses this device’s print screen.'}</p>
    {(p.method === 'ble' || p.method === 'usb') && <div className="sheet-actions"><span>{p.printer ?? 'Not connected'}</span><button className="btn" disabled={p.busy} onClick={() => void p.connect()}>Connect printer</button></div>}
    {p.method === 'ble' && <details><summary>Bluetooth settings and diagnostics</summary>
      <label>Piece size<select value={p.ble.size} onChange={e => { const next = { ...p.ble, size: e.target.value === 'auto' ? 'auto' as const : Number(e.target.value) }; p.setBle(next); saveBleSettings(next); }}><option value="auto">Automatic</option>{[20, 100, 180, 244].map(n => <option key={n} value={n}>{n} bytes</option>)}</select></label>
      <label>Write type<select value={p.ble.write} onChange={e => { const next = { ...p.ble, write: e.target.value as typeof p.ble.write }; p.setBle(next); saveBleSettings(next); }}><option value="auto">Automatic</option><option value="response">With response</option><option value="no-response">Without response</option></select></label>
      <label>Printer channel<select value={p.ble.channel} onChange={e => { const next = { ...p.ble, channel: e.target.value }; p.setBle(next); saveBleSettings(next); }}><option value="auto">Automatic</option>{bleChannels().map((c, i) => <option key={c.characteristic} value={c.characteristic}>{i + 1}: {shortUuid(c.service)}/{shortUuid(c.characteristic)}</option>)}</select></label>
      {report && <p className="hint" role="status">Last print: {report.ok ? 'sent' : 'failed'} · {report.pieces} pieces of {report.size} bytes · channel {report.channelNo}/{report.channels} · {report.write} {report.error}</p>}
    </details>}
    <label>Paper width<select aria-label="Paper width" value={p.paper} onChange={e => { p.setPaper(e.target.value); p.save('paper', e.target.value); }}><option value="58">58 mm</option><option value="80">80 mm</option></select></label>
    <label>Preparation tickets<select aria-label="Kitchen slip" value={p.slip} onChange={e => { p.setSlip(e.target.value); p.save('kitchenSlip', e.target.value); }}><option value="auto">When the station screen is not connected</option><option value="always">Every sale</option><option value="never">Never</option></select></label>
    <label className="check"><input type="checkbox" checked={p.logo} onChange={e => { p.setLogo(e.target.checked); p.save('printLogo', String(e.target.checked)); }} /> RaiRock logo on tablet and browser receipts</label>
    <label className="check"><input type="checkbox" checked={p.autoPrint} onChange={e => { p.setAutoPrint(e.target.checked); p.save('autoPrint', String(e.target.checked)); }} /> Print after every sale (counter mode)</label>
    {['usb', 'ble', 'rawbt'].includes(p.method) && <label className="check"><input type="checkbox" checked={p.cut} onChange={e => { p.setCut(e.target.checked); p.save('printCut', String(e.target.checked)); }} /> Cut paper (printers with a cutter)</label>}
    <div className="sheet-actions"><button className="btn" disabled={p.busy} onClick={() => void p.print({ test: true, station, created_at: new Date().toISOString(), items: [{ name: 'Test item', qty: 1, unit_price_cents: 10000 }], total_cents: 10000 })}>Print a test receipt</button><button className="btn primary" onClick={onClose}>Done</button></div>
  </Dialog>;
}

export function PrintProblem({ printing: p }: { printing: ReturnType<typeof useReceiptPrinting> }) {
  const problem = p.problem;
  if (!problem) return null;
  return <Dialog title="Printing needs attention" onClose={() => p.setProblem(null)}><p role="alert">{problem.message}</p><p>The sale is saved. Check the printer for partial output before a manual reprint.</p><div className="sheet-actions"><button className="btn" onClick={() => void p.send(problem.order, problem.parts, true)}>Use browser print screen</button><button className="btn primary" onClick={() => void p.send(problem.order, problem.parts)}>Retry print</button><button className="btn ghost" onClick={() => p.setProblem(null)}>Close</button></div></Dialog>;
}

export function BrowserReceipt({ order: o, config, paper, logo, parts }: { order: any; config: any; paper: string; logo: boolean; parts: Parts }) {
  if (!o) return null;
  const d = discount(o);
  return <div className="print-receipt" data-paper={paper}>{parts.receipt && <>
    {logo && <img className="r-logo" src="/rairock/brand/logo.png" alt="" />}<div className="r-center r-name">{config?.name ?? STORE_NAME}</div>
    {config?.title && <div className="r-center">{config.title}</div>}{config?.header?.map((s: string) => <div className="r-center" key={s}>{s}</div>)}<hr className="r-double" />
    {o.test && <div className="r-center">TEST ONLY — NOT A SALE</div>}{o.offline && <div>Saved offline · provisional receipt</div>}{o.reprint && <div>REPRINT</div>}
    {o.heading&&<div className="r-center"><strong>{o.heading}</strong></div>}{!o.heading&&(o.status==='open'||o.unpaid)&&<div className="r-center"><strong>CASHIER ORDER COPY — UNPAID</strong></div>}
    <div className="r-row"><strong>{o.status==='open'||o.unpaid?'Order':'Receipt'} #{label(o) || 'pending'}</strong><span>{time(o.created_at)}</span></div>
    {o.table_name && <div>{o.table_name}{o.guests ? ` · ${o.guests} guests` : ''}</div>}{o.staff_name && <div>Served by {o.staff_name}</div>}<hr />
    {o.items?.map((i: any, n: number) => <div className="r-item" key={n}><div className="r-row"><span>{i.qty} × {portionLabel(i)}</span><span>{money(i.qty * i.unit_price_cents)}</span></div>{i.qty > 1 && <div className="r-each">{money(i.unit_price_cents)} each</div>}{i.note && <div className="r-note">Note: {i.note}</div>}{d?.kind==='shared'&&i.discount_eligible_qty===0&&<div>Full price - excluded from shared discount</div>}</div>)}<hr />
    {(o.discount_cents > 0 || o.tax_cents > 0) && <div className="r-row"><span>Subtotal</span><span>{money(o.subtotal_cents)}</span></div>}
    {o.discount_cents > 0 && <><div className="r-row"><span>Discount {d?.label}</span><span>−{money(o.discount_cents)}</span></div>{d?.reason && <div>{d.reason}</div>}{d?.kind==='shared'&&<div>{d.seniors+d.pwd} of {d.diners} diners at {d.value/100}%</div>}</>}
    {o.tax_cents > 0 && <div className="r-row"><span>Tax</span><span>{money(o.tax_cents)}</span></div>}
    <div className="r-row r-total"><strong>TOTAL</strong><strong>{money(o.total_cents)}</strong></div>{o.cash_tendered_cents != null && <><div className="r-row"><span>Cash</span><span>{money(o.cash_tendered_cents)}</span></div><div className="r-row"><span>Change</span><span>{money(o.change_cents)}</span></div></>}
    <hr className="r-double" />{config?.footer?.map((s: string) => <div className="r-center" key={s}>{s}</div>)}
  </>}{parts.slip && (parts.slipStations??PREP_STATIONS).filter(station=>kitchenLines(o,station).length>0).map((station,n)=><div className="r-slip" key={station} data-station={station}>{(parts.receipt||n>0)&&<div className="r-tear">- - - - tear here - - - -</div>}<div className="r-center">{STORE_NAME}</div><div className="r-center r-banner">{station==='barista'?'BARISTA ORDER':'KITCHEN ORDER'}</div><div className="r-center r-slip-table">{o.table_name??'Takeout'}</div><div>Order #{label(o)||'pending'} - {time(o.created_at)}</div>{o.offline&&<div>PROVISIONAL - SAVED OFFLINE</div>}{o.reprint&&<div>REPRINT</div>}<hr/>{kitchenLines(o,station).map((i:any,n:number)=><div className="r-slip-line" key={n}>{i.qty} x {portionLabel(i)}{i.note&&<div className="r-note">Note: {i.note}</div>}</div>)}<hr/></div>)}</div>;
}

import { completionField, slipBanner, stationItems, stationOpen, versionField, ticketRevisionField, type PreparationStation } from '../../../preparation.js';
import { portionLabel } from '../../../sale-portions.js';
import { DiningHistory, DiningKitchen } from '../dining';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../shared/api';
import { time } from '../shared/format';
import { oneAtATime, useLive, useSession, type LiveAsks } from '../shared/hooks';
import { chime, ring } from '../shared/sound';
import { StaffMessages } from '../shared/Messages';
import { STORE, STORE_NAME, storeUrl } from '../shared/store';
import type { Line, Order } from '../shared/types';
import { Dialog, Logo, TopBar } from '../shared/ui';
import { PrinterStrip, usePrinterHolders } from '../shared/PrinterStrip';
import { KitchenPrintBanner, KitchenPrinterSettings, orderKey, printedHere, useKitchenPrinting, type KitchenSlip } from './KitchenPrinting';

// "12 min", "1 h 20 min", "2 d": short enough to stay on one line of the ticket.
const waited = (minutes: number) => minutes < 60 ? `${minutes} min` : minutes < 1440 ? `${Math.floor(minutes / 60)} h${minutes % 60 ? ` ${minutes % 60} min` : ''}` : `${Math.floor(minutes / 1440)} d`;

const itemState = (i: Line) => i.kitchen_ready_at ? 'ready' : i.kitchen_started_at ? 'cooking' : 'waiting';

// What the kitchen printer prints for a counter order, and for a table's order (from the Unpaid tabs).
const counterSlip = (o: Order, station: PreparationStation): KitchenSlip => ({ preparation_station:station,key: `${orderKey(o)}:${o[ticketRevisionField(station)] ?? o.edit_count ?? 0}`, label: String(o.receipt_label ?? o.receipt_no), table_name: o.table_name ?? null, guests: o.guests ?? null, created_at: o.ordered_at??o.created_at, changed_at:o.edited_at??(o as any).received_at, banner: o[ticketRevisionField(station)]==null&&o.edit_count ? 'ORDER CHANGED' : slipBanner(o as any,station), items: stationItems(o,station).map(i => ({ qty: i.qty, name: portionLabel(i), note:i.note })) });
const tableSlip = (t: any): KitchenSlip => ({ key: `table:${t.submission.id}:${t.submission.change_seq ?? 0}`, label: '', table_name: t.title, guests: t.visit.guests, created_at: t.time, banner: t.status === 'cancelled' ? 'CANCELLED' : t.submission.change_seq ? 'ORDER CHANGED' : undefined, items: t.lines.filter((l: any) => l.sends_to_kitchen !== 0).map((l: any) => ({ qty: l.qty, name: l.name, note: l.note })) });

const cancelledSlip = (o: any, station: PreparationStation): KitchenSlip => ({...counterSlip(o,station),key:`${orderKey(o)}:void`,banner:'CANCELLED',changed_at:o.voided_at??new Date().toISOString()});

// The food an edit took off an order altogether, while the kitchen still had its ticket.
const removedSlip = (o: any, station: PreparationStation): KitchenSlip => { let items = []; try { items = JSON.parse(o.kitchen_removed_json) ?? []; } catch { /* nothing to call off */ }
  return {...counterSlip({...o,items},station),key:`${orderKey(o)}:removed:${o[ticketRevisionField(station)]??0}`,banner:'CANCELLED',changed_at:o.kitchen_removed_at??new Date().toISOString()}; };
// What to call off on paper for this order, if its ticket printed here, or at the till while this screen was off, and the food isn't already done.
const calledOff = (o: any, station: PreparationStation) => o[completionField(station)]||!['voided','cancelled'].includes(o.status)&&!o.kitchen_removed_json||!printedHere(station,o)&&!(o.till_slip>0) ? null
  : ['voided','cancelled'].includes(o.status) ? cancelledSlip(o,station) : removedSlip(o,station);

// Inside the owner's general terminal the display starts by itself: no tap-to-start cover, fullscreen or wake lock.
export function Kitchen({station='kitchen'}:{station?:PreparationStation}) {
  // Only food reaches this screen: drinks are served by the waiter and never become kitchen tickets.
  const title='Kitchen',making='Cooking',mark='\u{1F525}';
  const ITEM_LABEL={waiting:'Waiting - tap to start',cooking:making+' - tap when ready',ready:'Ready - tap to undo'};
  const {user,ready}=useSession(station),[tickets,setTickets]=useState<Order[]>([]),[started,setStarted]=useState(window.self!==window.top),[offline,setOffline]=useState(false),[now,setNow]=useState(Date.now()),[tableTickets,setTableTickets]=useState(0),[historyOpen,setHistoryOpen]=useState(false),[tableSlips,setTableSlips]=useState<KitchenSlip[]>([]),[printerOpen,setPrinterOpen]=useState(false),[cancelled,setCancelled]=useState<KitchenSlip[]>([]);
  const pending=useRef(new Set<number>()),startedNow=useRef(started);startedNow.current=started;
  // `versions`: the latest of each ticket this screen has seen. `heard`: updates that came in while the list was on its way.
  const versions=useRef(new Map<number,number>()),heard=useRef(new Map<number,Order>()),shown=useRef(new Set<number>()),retry=useRef<number|undefined>(undefined),looked=useRef(false),[loaded,setLoaded]=useState(false);
  const [busy,setBusy]=useState<Set<number>>(new Set()),[ticketErrors,setTicketErrors]=useState<Record<number,string>>({});
  // Shows one ticket as the server last told it. An older answer arriving late changes nothing.
  const take=useCallback((o:Order)=>{
    if((o.version??0)<(versions.current.get(o.id)??0))return false;
    versions.current.set(o.id,o.version??0);heard.current.set(o.id,o);
    const open=stationOpen(o,station),fresh=open&&!shown.current.has(o.id);if(open)shown.current.add(o.id);
    setTickets(v=>open?[...v.filter(x=>x.id!==o.id),o].sort((a,b)=>a.id-b.id):v.filter(x=>x.id!==o.id));
    return fresh;
  },[station]);
  const load=useMemo(()=>oneAtATime(async()=>{
    window.clearTimeout(retry.current);heard.current=new Map();
    let gone:KitchenSlip[]=[];
    try{
      // An order called off while this screen was reloading or offline still gets its CANCELLED slip, if its ticket printed
      // here. Looked up before the board changes: a ticket that leaves it is no longer remembered as half printed.
      const [rows,off]=await Promise.all([api<Order[]>(`/api/kitchen/tickets?station=${station}`,{timeoutMs:12000}),api<Order[]>(`/api/kitchen/cancelled?station=${station}`,{timeoutMs:6000}).catch(()=>[] as Order[])]);
      gone=off.flatMap(o=>calledOff(o,station)??[]);
      const board=new Map(rows.map(o=>[o.id,o]));
      // What came in while the list was on its way is at least as new as the list.
      for(const o of heard.current.values())if((o.version??0)>=(board.get(o.id)?.version??0)){if(stationOpen(o,station))board.set(o.id,o);else board.delete(o.id);}
      const open=[...board.values()].sort((a,b)=>a.id-b.id),missed=open.some(o=>!shown.current.has(o.id));
      for(const o of open){shown.current.add(o.id);versions.current.set(o.id,o.version??0);}
      setTickets(open);
      // Orders that came in while the connection was down ring now. The first look at the board doesn't.
      if(looked.current&&missed&&startedNow.current)ring();
      looked.current=true;setLoaded(true);
    }catch{retry.current=window.setTimeout(()=>void load(),3000);return;}
    if(gone.length)setCancelled(v=>{const known=new Set(v.map(s=>s.key));const more=gone.filter(s=>!known.has(s.key));return more.length?[...v,...more]:v;});
  }),[station]);
  useEffect(()=>()=>window.clearTimeout(retry.current),[]);
  const event=useCallback((name:string,o:any)=>{
    if(!['order.created','order.updated','ticket.updated'].includes(name)||!o?.items)return;
    // Order numbers start again after the statistics are reset: a new order is never mistaken for an old one.
    if(name==='order.created'&&(versions.current.get(o.id)??0)>(o.version??0)){versions.current.delete(o.id);shown.current.delete(o.id);}
    const slip=name==='order.created'?null:calledOff(o,station);
    if(slip)setCancelled(v=>[...v.filter(s=>!s.key.startsWith(`${orderKey(o)}:`)),slip]);
    const fresh=take(o);
    if(startedNow.current){if(fresh)ring();else if(name==='order.updated')chime();}
  },[station,take]);
  const onTableTickets=useCallback((list:any[])=>setTableSlips(list.filter(t=>t.submission).map(tableSlip)),[]);
  const holders=usePrinterHolders(),asks=useRef<LiveAsks>({status:()=>({prints:false})});const state=useLive(event,{status:()=>asks.current.status!(),takeover:d=>asks.current.takeover?.(d)??Promise.resolve(false),share:()=>asks.current.share?.()??null});
  const printing=useKitchenPrinting([...tickets.filter(o=>stationOpen(o,station)).map(o=>counterSlip(o,station)),...tableSlips,...cancelled].filter(s=>s.items?.length),started && window.self === window.top,station,loaded,state==='Live');asks.current=printing;
  // The board is asked for again every 30 seconds too: a missed update never leaves an order off the screen for long.
  useEffect(()=>{if(state==='Live')void load();},[state,load]);useEffect(()=>{void load();const id=setInterval(()=>{setNow(Date.now());void load();},30000);return()=>clearInterval(id);},[load]);
  async function begin(){setStarted(true);chime();void printing.wake();try{await document.documentElement.requestFullscreen?.();}catch{}try{await navigator.wakeLock?.request('screen');}catch{}}
  // The screen may only stay on while it's showing: ask again each time the kitchen comes back to it.
  useEffect(()=>{if(!started||window.self!==window.top)return;const awake=()=>{if(document.visibilityState==='visible')void navigator.wakeLock?.request('screen').catch(()=>{});};document.addEventListener('visibilitychange',awake);return()=>document.removeEventListener('visibilitychange',awake);},[started]);
  async function change(o:Order,body:Record<string,unknown>,itemId?:number){
    if(state==='Offline'||pending.current.has(o.id))return;
    pending.current.add(o.id);setBusy(new Set(pending.current));
    setTicketErrors(current=>({...current,[o.id]:''}));
    try{
      const updated=await api<Order>(itemId?`/api/orders/${o.id}/items/${itemId}/kitchen`:`/api/orders/${o.id}/kitchen`,{method:'PATCH',timeoutMs:12000,body:{...body,station,expectedVersion:o.version,expectedStationVersion:o[versionField(station)]}});
      // The answer is the whole ticket: show it now instead of asking for the full board again.
      if(updated?.items)take(updated);else void load();
    }catch(e){setTicketErrors(current=>({...current,[o.id]:(e as Error).message}));void load();}
    finally{pending.current.delete(o.id);setBusy(new Set(pending.current));}
  }
  async function update(o:Order,next:string){await change(o,{status:next});}
  // An item can be undone until the cook explicitly closes its ticket with Done.
  async function stepItem(o:Order,i:Line){const current=itemState(i),next=current==='waiting'?'cooking':current==='cooking'?'ready':'waiting';await change(o,{state:next},i.id);}
  if(!ready)return <div className="loading">Opening {title.toLowerCase()}…</div>;
  return <div className="kitchen-page" data-station={station}><TopBar title={STORE_NAME} subtitle={`${title} · ${tickets.length+tableTickets} open`} state={state} user={user}><StaffMessages/><button className="btn ghost small" onClick={()=>setPrinterOpen(true)}>{printing.settings.on?'Printer · on':'Printer'}</button>{STORE==='ambiente'&&<button className="btn ghost small" onClick={()=>setHistoryOpen(true)}>Undo</button>}</TopBar><PrinterStrip holders={holders} here={printing.holding?['kitchen']:[]} onOpen={()=>setPrinterOpen(true)}/>{state==='Offline'&&<div className="offline-banner">Connection lost — new orders will not appear until it’s back</div>}<KitchenPrintBanner printing={printing} started={started&&window.self===window.top}/>{STORE==='ambiente'&&<DiningKitchen role="kitchen" started={started} chime={()=>chime()}/>}<main className="tickets">{tickets.filter(o=>stationOpen(o,station)).map(o=>{const age=Math.max(0,Math.floor((now-new Date(o.ordered_at??o.created_at).getTime())/60000)), kitchenItems=stationItems(o,station),readyCount=kitchenItems.filter(i=>i.kitchen_ready_at).length,cookingCount=kitchenItems.filter(i=>itemState(i)==='cooking').length,waitingCount=kitchenItems.filter(i=>itemState(i)==='waiting').length,working=busy.has(o.id),begun=kitchenItems.some(i=>itemState(i)!=='waiting');return <article className={`ticket ${begun?'preparing':'new'} ${age>=10?'late':''}`} key={o.id}><div className="ticket-head"><h2>#{o.receipt_label??o.receipt_no} <span className="ticket-table">{o.table_name??'Takeout'}</span></h2><span className="ticket-age">{waited(age)} · {time(o.ordered_at??o.created_at)}</span></div><div className="ticket-state">{begun?'Preparing':'New'}{` · ${kitchenItems.length} item${kitchenItems.length===1?'':'s'}`}{cookingCount>0&&` · ${cookingCount} ${making.toLowerCase()}`}{readyCount>0&&` · ${readyCount} of ${kitchenItems.length} ready`} {o.edit_count>0&&<span className="pill">Edited</span>}</div><ul>{kitchenItems.map((i,n)=>{const st=itemState(i);return <li key={i.id??n}><button type="button" className={`ticket-item ${st}`} aria-label={`${i.qty} ${portionLabel(i)}: ${ITEM_LABEL[st]}`} disabled={!i.id||state==='Offline'||working} onClick={()=>void stepItem(o,i)}><span className="tick" aria-hidden="true">{st==='ready'?'✓':st==='cooking'?mark:''}</span><span className="ti-body"><span><b className="q">{i.qty}×</b><span className="ti-name">{portionLabel(i)}</span></span>{i.note&&<small className="item-preparation-note">Note: {i.note}</small>}<small className="ti-state">{ITEM_LABEL[st]}</small></span></button></li>;})}</ul><footer className="ticket-actions">{ticketErrors[o.id]&&<p className="status error" role="alert">{ticketErrors[o.id]}</p>}<p className={`hint ${readyCount===kitchenItems.length?'':'done-note'}`}>{readyCount===kitchenItems.length?'All items ready - press Done to close this ticket.':'Done marks all items ready and closes this ticket.'}</p><div className="ticket-buttons"><button type="button" className="btn" disabled={state==='Offline'||working||!waitingCount} onClick={()=>void update(o,'preparing')}>Start all</button><button type="button" className="btn primary" disabled={state==='Offline'||working||readyCount+cookingCount===0} onClick={()=>void update(o,'ready')}>Done</button></div></footer></article>})}{tickets.length===0&&tableTickets===0&&<div className="kitchen-empty"><Logo large/><p>No open tickets</p></div>}</main>{printerOpen&&<KitchenPrinterSettings printing={printing} onClose={()=>setPrinterOpen(false)}/>}{historyOpen&&<Dialog title="Undo a past action" onClose={()=>setHistoryOpen(false)}><DiningHistory role="kitchen"/></Dialog>}{!started&&<button className="start-overlay" onClick={()=>void begin()}><Logo large/><strong>Tap to start {station} display</strong><span>Turns on the new-order chime and keeps the screen awake</span></button>}</div>;
}

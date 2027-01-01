import { kitchenLabel } from './shared';
import React, { useId, useLayoutEffect, useRef, useState } from 'react';
import { time } from '../shared/format';
import { STORE } from '../shared/store';
import type { DiningTable } from '../shared/types';
import { CHAIR, chairsFor, couchFor, isCouch, minutesSince, tableLabel } from './tables';
import { RAIROCK_DIVIDER_Y, RAIROCK_FLOOR } from '../../../rairock-floor-plan.js';
import { floorPresentation } from './floor-presentation';

// A dropped table snaps into line: its centre moves onto the nearest row (rows are 120 apart, centred at
// 165, 285 …) or another table's row or column, when it's within SNAP of one.
const SNAP = 26, ROW_PITCH = 120, FIRST_ROW = 165;
function snapped(t: DiningTable, x: number, y: number, tables: DiningTable[]) {
  const others = tables.filter(o => o.id !== t.id), cx = x + t.w / 2, cy = y + t.h / 2;
  const nearest = (value: number, lines: number[]) => lines.reduce((best, line) => Math.abs(line - value) < Math.abs(best - value) ? line : best, Infinity);
  const row = FIRST_ROW + Math.round((cy - FIRST_ROW) / ROW_PITCH) * ROW_PITCH;
  const sx = nearest(cx, others.map(o => o.x + o.w / 2)), sy = nearest(cy, [row, ...others.map(o => o.y + o.h / 2)]);
  return { x: Math.round((Math.abs(sx - cx) <= SNAP ? sx : cx) - t.w / 2), y: Math.round((Math.abs(sy - cy) <= SNAP ? sy : cy) - t.h / 2) };
}

// The dining room as drawn by the owner. Tap a table to pick it; in admin, drag tables to move them.
// With `heat`, each table is shaded by how much it's used (level 0 = not at all, 1–5 = least to most) instead
// of whether it's free, and `describe` names it for screen readers and the hover note.
export type FloorHeat = { level: Record<number, number>; describe: (t: DiningTable) => string };
export function FloorMap({ tables, selectedId, onPick, onMove, heat, onHover, draftIds = [], zoomable = false }: { tables: DiningTable[]; selectedId?: number | null; onPick: (t: DiningTable) => void; onMove?: (t: DiningTable, x: number, y: number) => void; draftIds?: number[]; zoomable?: boolean; heat?: FloorHeat; onHover?: (t: DiningTable | null) => void }) {
  const svg = useRef<SVGSVGElement>(null), ids = useId().replace(/[^a-zA-Z0-9]/g, ''), shadow = `fm-shadow-${ids}`, floor = `fm-floor-${ids}`;
  const [drag, setDrag] = useState<{ id: number; dx: number; dy: number; x: number; y: number; moved: boolean } | null>(null);
  const [zoom,setZoom]=useState(1);
  const [viewportSize,setViewportSize]=useState({width:1000,height:560});
  const viewport=useRef<HTMLDivElement>(null);
  const rairock = STORE === 'rairock';
  const adaptive = rairock && zoomable;
  const presentation = adaptive ? floorPresentation(viewportSize.width,viewportSize.height) : null;
  useLayoutEffect(() => {
    if(!adaptive || !viewport.current)return;
    const element=viewport.current;
    const resize=()=>{if(element.clientWidth && element.clientHeight)setViewportSize({width:element.clientWidth,height:element.clientHeight});};
    resize();
    const observer=new ResizeObserver(resize);observer.observe(element);
    return ()=>observer.disconnect();
  },[adaptive]);
  const bounds = presentation ? {x:0,y:0,width:presentation.width,height:presentation.height} : rairock ? { x: 0, y: 0, ...RAIROCK_FLOOR } : { x: 0, y: 70, width: 1280, height: 640 };
  const constrain = (t: DiningTable, x: number, y: number) => ({
    x: Math.max(bounds.x + 26, Math.min(bounds.x + bounds.width - t.w - 26, x)),
    y: Math.max(bounds.y + 26, Math.min(bounds.y + bounds.height - t.h - 26, y)),
  });
  const point = (e: React.PointerEvent) => { const p = svg.current!.createSVGPoint(); p.x = e.clientX; p.y = e.clientY; return p.matrixTransform(svg.current!.getScreenCTM()!.inverse()); };
  const drawing = <svg ref={svg} viewBox={`${bounds.x} ${bounds.y} ${bounds.width} ${bounds.height}`} style={zoomable?{width:`${zoom*100}%`,height:`${zoom*100}%`,minWidth:0,minHeight:0}:undefined} role="group" aria-label="Floor map"
    onPointerMove={e => { if (!drag) return; const t = tables.find(t => t.id === drag.id); if (!t) return; const p = point(e); setDrag({ ...drag, ...constrain(t, p.x - drag.dx, p.y - drag.dy), moved: true }); }}
    onPointerCancel={() => setDrag(null)}
    onPointerUp={() => { if (!drag) return; const t = tables.find(x => x.id === drag.id); if (t && drag.moved) { const p = snapped(t, drag.x, drag.y, tables), position = constrain(t, p.x, p.y); onMove?.(t, position.x, position.y); } else if (t) window.setTimeout(() => onPick(t), 60); /* after the tap is over: the boxes that appear now must not take it too, and open the keyboard */ setDrag(null); }}>
    {rairock && <desc>RaiRock floor plan: two tent tables at upper left, one above the cashier, three above the divider, eight in the central cluster, and twelve in two rows of six at right. The twelve right-hand tables each seat six, with two chairs on the left, two on the right, one above and one below. Other table capacities follow the chairs in the sketch. The lowest central row has two four-seat tables and one single-seat table. Schematic spacing.</desc>}
    <defs>
      <filter id={shadow} x="-20%" y="-20%" width="140%" height="160%"><feDropShadow dx="0" dy="2" stdDeviation="2.2" floodColor="#3a2314" floodOpacity=".22" /></filter>
      <pattern id={floor} width="32" height="32" patternUnits="userSpaceOnUse"><circle cx="16" cy="16" r="1.4" className="fm-floor-dot" /></pattern>
    </defs>
    <rect className="fm-room" x={presentation?4:14} y={bounds.y + (presentation?4:6)} width={bounds.width - (presentation?8:28)} height={bounds.height - (presentation?8:12)} rx="18" />
    {!rairock && <rect x="14" y={bounds.y + 6} width={bounds.width - 28} height={bounds.height - 12} rx="18" fill={`url(#${floor})`} />}
    {presentation && <g className="fm-decor fm-rairock-decor fm-responsive-decor" aria-hidden="true">
      <path className="fm-tent" d={`M${presentation.tent.x} ${presentation.tent.bottom} H${presentation.tent.right} V${presentation.tent.y}`} />
      <text className="fm-area-label" x={presentation.tent.right+14} y={presentation.tent.bottom/2} transform={`rotate(90 ${presentation.tent.right+14} ${presentation.tent.bottom/2})`}>TENT</text>
      <rect className="fm-cashier" x={presentation.cashier.x} y={presentation.cashier.y} width={presentation.cashier.w} height={presentation.cashier.h} />
      <text className="fm-area-label" x={presentation.cashier.x+presentation.cashier.w/2} y={presentation.cashier.y+presentation.cashier.h/2}>CASHIER</text>
      <path className="fm-divider" d={`M${presentation.divider.x} ${presentation.divider.y} H${presentation.divider.end}`} />
    </g>}
    {rairock && !presentation && <g className="fm-decor fm-rairock-decor" aria-hidden="true">
      <path className="fm-tent" d={`M24 ${RAIROCK_DIVIDER_Y} H345 V24`} />
      <text className="fm-area-label" x="370" y="190" transform="rotate(90 370 190)">TENT</text>
      <path className="fm-cashier" d="M24 645 H345 V1096 H24 Z" />
      <text className="fm-area-label" x="184" y="800">CASHIER</text>
      <path className="fm-divider" d={`M445 ${RAIROCK_DIVIDER_Y} H${bounds.width - 20}`} />
    </g>}
    {STORE === 'ambiente' && <g className="fm-decor" aria-hidden="true">
      <rect className="fm-balcony" x="100" y="84" width="166" height="508" rx="14" /><text className="fm-area-label" x="183" y="105">BALCONY</text>
      <path className="fm-cashier" d="M300 345 H500 L505 310 H670 V705 H300 Z" /><text className="fm-area-label" x="485" y="520">CASHIER</text>
      <line className="fm-entrance" x1="550" y1="78" x2="690" y2="78" /><text className="fm-area-label" x="620" y="106">ENTRANCE</text>
    </g>}
    {tables.map(t => { const x = presentation?0:drag?.id === t.id ? drag.x : t.x, y = presentation?0:drag?.id === t.id ? drag.y : t.y, size = Math.min(20, t.w / Math.max(2, tableLabel(t.name).length) * 1.5);
      const scale=presentation?.scale??1, projected=presentation?.project(t);
      const transform=projected?`translate(${projected.cx-t.w*scale/2} ${projected.cy-t.h*scale/2}) scale(${scale})`:undefined;
      const hitX=presentation?Math.max(26,(44/scale-t.w)/2):26,hitY=presentation?Math.max(26,(44/scale-t.h)/2):26;
      const sideStatus=!!presentation && /^Table [12]$/.test(t.name);
      const hitEnd=sideStatus&&!heat&&(t.party||t.group||draftIds.includes(t.id))?Math.max(hitX,44):hitX;
      const joined = t.group ? t.group.tables.map(g => tableLabel(g.name)).join('+') : '';
      const state = heat ? `heatmap heat-${heat.level[t.id] ?? 0}` : t.party ? 'busy' : '';
      return <g key={t.id} transform={transform} className={`fm-table ${state} ${selectedId === t.id ? 'selected' : ''} ${onMove ? 'movable' : ''}`} role="button" tabIndex={0} aria-label={heat ? heat.describe(t) : `${t.name}, ${t.seats} seats, ${t.party ? `occupied ${minutesSince(t.party.seated_at)} min` : 'free'}${joined ? `, joined ${joined}` : ''}`}
        onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onPick(t); } }}
        onPointerEnter={() => onHover?.(t)} onPointerLeave={() => onHover?.(null)} onFocus={() => onHover?.(t)} onBlur={() => onHover?.(null)}
        onPointerDown={e => { if (onMove) { const p = point(e); (e.currentTarget.ownerSVGElement as SVGSVGElement).setPointerCapture(e.pointerId); setDrag({ id: t.id, dx: p.x - t.x, dy: p.y - t.y, x: t.x, y: t.y, moved: false }); } }}
        onClick={() => { if (!onMove) onPick(t); }}>
        <title>{heat ? heat.describe(t) : `${t.name} · ${t.seats} seats${t.party ? ` · seated ${time(t.party.seated_at)}` : ''}`}</title>
        <rect className="fm-hit" x={x - hitX} y={y - hitY} width={t.w + hitX + hitEnd} height={t.h + hitY*2} />
        {chairsFor(t, x, y, rairock).map((c, i) => <rect key={i} className="fm-chair" x={c.x} y={c.y} width={CHAIR} height={CHAIR} rx="5" />)}
        {isCouch(t.name) && (({ frame, cushions }) => <>{frame.map((r, i) => <rect key={`f${i}`} className="fm-couch" x={r.x} y={r.y} width={r.w} height={r.h} rx="9" />)}{cushions.map((c, i) => <rect key={`c${i}`} className="fm-chair" x={c.x} y={c.y} width={c.w} height={c.h} rx="5" />)}</>)(couchFor(t, x, y))}
        <rect className="fm-top" x={x} y={y} width={t.w} height={t.h} rx={t.seats <= 2 ? 10 : 9} filter={`url(#${shadow})`} />
        <text x={x + t.w / 2} y={y + t.h / 2} fontSize={presentation?Math.min(22/scale,t.w/(Math.max(2,tableLabel(t.name).length)*.55)):size}>{tableLabel(t.name)}</text>
        {!heat&&(t.party||joined||draftIds.includes(t.id))&&<text className="fm-status" style={presentation?{fontSize:12/scale,textAnchor:sideStatus?'start':'middle'}:undefined} data-status={t.party?.kitchen?.status??'none'} x={x+(sideStatus?t.w+34:t.w/2)} y={y+(sideStatus?t.h/2:t.h+39)} textAnchor={sideStatus?'start':'middle'}>{t.party?kitchenLabel(t.party.kitchen?.status):draftIds.includes(t.id)?'Saved draft':'Joined'}{t.party&&draftIds.includes(t.id)?' · Draft':''}{joined?` · ${joined}`:''}</text>}
      </g>; })}
  </svg>;
  return <div className={`floor-map${zoomable?' readable-map':''}${adaptive?' responsive-map':''}`}>
    {zoomable&&<div className="map-tools"><span>Floor map</span><div role="group" aria-label="Map zoom">
      <button type="button" className="btn small" aria-label="Smaller tables" disabled={zoom<=1} onClick={()=>setZoom(z=>Math.max(1,z-.25))}>{'\u2212'}</button>
      <button type="button" className="btn small" aria-pressed={zoom===1} onClick={()=>{setZoom(1);viewport.current?.scrollTo(0,0);}}>Fit map</button>
      <button type="button" className="btn small" aria-label="Larger tables" disabled={zoom>=2} onClick={()=>setZoom(z=>Math.min(2,z+.25))}>+</button>
      <span aria-live="polite">{Math.round(zoom*100)}%</span>
    </div></div>}
    {zoomable?<div className="floor-map-viewport" ref={viewport} tabIndex={0} aria-label="Scrollable floor map">{drawing}</div>:drawing}
    {!heat && <div className="fm-key"><span><i className="fm-swatch" />Free</span><span><i className="fm-swatch busy" />Occupied</span><span><i className="fm-swatch selected" />Selected</span>{zoomable&&zoom>1&&<span className="map-pan-hint">Swipe to move - Fit map for overview</span>}</div>}
  </div>;
}

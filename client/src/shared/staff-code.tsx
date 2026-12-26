import { useEffect, useState, type MouseEvent, type PointerEvent } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { flashKey } from './key-press';
import './staff-code.css';

// The staff-code prompt. When the server answers an action with "needsCode", the API helper asks here and
// sends the action again with the code. The code goes in a header, never in the saved request, so a retried
// payment keeps exactly the same contents. It is kept only for that one action.
// The cashier's Stock tab instead opens with a code that stays until the tab is left (setSessionCode).
let sessionCode: string | null = null;
export const setSessionCode = (code: string | null) => { sessionCode = code; };
export const currentSessionCode = () => sessionCode;

type Ask = { message: string; resolve: (code: string | null) => void };
let root: Root | null = null, show: ((ask: Ask | null) => void) | null = null, waiting: Promise<string | null> | null = null;

export function askStaffCode(message: string): Promise<string | null> {
  // Several requests needing a code at once share one prompt.
  if (waiting) return waiting;
  // The on-screen keyboard of the form behind it makes room for the pad.
  if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  if (!root) {
    const host = document.createElement('div');
    host.className = 'staff-code-host';
    document.body.append(host);
    root = createRoot(host);
    root.render(<StaffCodePrompt register={fn => { show = fn; }}/>);
  }
  waiting = new Promise<string | null>(resolve => {
    const open = () => show ? show({ message, resolve: code => { waiting = null; show?.(null); resolve(code); } }) : window.setTimeout(open, 10);
    open();
  });
  return waiting;
}

function StaffCodePrompt({ register }: { register: (fn: (ask: Ask | null) => void) => void }) {
  const [ask, setAsk] = useState<Ask | null>(null), [code, setCode] = useState('');
  useEffect(() => { register(next => { setAsk(next); setCode(''); }); }, [register]);
  useEffect(() => {
    if (!ask) return;
    const key = (e: KeyboardEvent) => {
      if (/^\d$/.test(e.key)) setCode(c => (c + e.key).slice(0, 6));
      else if (e.key === 'Backspace') setCode(c => c.slice(0, -1));
      else if (e.key === 'Enter') { e.preventDefault(); if (code.length >= 4) ask.resolve(code); }
      else if (e.key === 'Escape') ask.resolve(null);
      else return;
      e.stopPropagation();
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [ask, code]);
  if (!ask) return null;
  const press = (d: string) => setCode(c => (c + d).slice(0, 6));
  // Keys act on touch, not when the finger lifts; the click after a touch is ignored, a keyboard's or reader's isn't.
  const onKey = (action: () => void) => ({
    onPointerDown: (e: PointerEvent<HTMLButtonElement>) => { if (e.button !== 0) return; e.preventDefault(); flashKey(e.currentTarget); action(); },
    onClick: (e: MouseEvent) => { if (e.detail === 0) action(); },
  });
  return <div className="dialog-backdrop staff-code-backdrop">
    <section className="sheet staff-code-sheet" role="dialog" aria-modal="true" aria-label="Staff code">
      <h2>Staff code</h2>
      <p className="staff-code-message">{ask.message}</p>
      <output className="staff-code-dots" aria-label={`${code.length} digits entered`}>{Array.from({ length: Math.max(4, code.length) }, (_, n) => <span key={n} className={n < code.length ? 'on' : ''}/>)}</output>
      <div className="staff-code-pad" role="group" aria-label="Staff code keypad">
        {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map(d => <button type="button" key={d} {...onKey(() => press(d))}>{d}</button>)}
        <button type="button" aria-label="Clear" {...onKey(() => setCode(''))}>C</button>
        <button type="button" {...onKey(() => press('0'))}>0</button>
        <button type="button" aria-label="Delete" {...onKey(() => setCode(c => c.slice(0, -1)))}>⌫</button>
      </div>
      <div className="sheet-actions">
        <button type="button" className="btn ghost" onClick={() => ask.resolve(null)}>Cancel</button>
        <button type="button" className="btn primary" disabled={code.length < 4} onClick={() => ask.resolve(code)}>Continue</button>
      </div>
    </section>
  </div>;
}

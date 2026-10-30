import { useState } from 'react';
import { Dialog } from './shared/ui';

export default function QuantityEditor({ name, qty, onSave, onClose }: {
  name: string; qty: number; onSave: (qty: number) => void; onClose: () => void;
}) {
  const [value, setValue] = useState(String(qty));
  const valid = /^\d+$/.test(value) && Number(value) >= 1 && Number(value) <= 99;
  return <Dialog title={`Quantity for ${name}`} onClose={onClose}>
    <form onSubmit={e => { e.preventDefault(); if (valid) onSave(Number(value)); }}>
      <label>Item quantity<input autoFocus type="number" inputMode="numeric" enterKeyHint="done" min="1" max="99" step="1" required value={value} onFocus={e => e.currentTarget.select()} onChange={e => setValue(e.target.value)}/></label>
      <div className="discount-presets" role="group" aria-label="Quick quantities">{[1, 2, 5, 10].map(n => <button type="button" className="chip" key={n} onClick={() => setValue(String(n))}>{n}</button>)}</div>
      <p className="hint">Changes apply to this line, including its preparation note and portion price. Use − to remove an item.</p>
      <div className="sheet-actions"><button type="button" className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={!valid}>Save quantity</button></div>
    </form>
  </Dialog>;
}

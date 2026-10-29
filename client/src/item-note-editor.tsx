import { useState } from 'react';
import { Dialog } from './shared/ui';

export default function ItemNoteEditor({ name, qty, initial = '', onClose, onSave }: {
  name: string; qty: number; initial?: string; onClose: () => void; onSave: (note: string, one: boolean) => void;
}) {
  const [note, setNote] = useState(initial), [one, setOne] = useState(false);
  return <Dialog title={`Note for ${name}`} onClose={onClose}><form onSubmit={e => { e.preventDefault(); onSave(note.trim(), one); }}>
    <label>Preparation note (optional)<textarea autoFocus maxLength={300} rows={3} placeholder="For example: no onions, sauce on the side" value={note} onChange={e => setNote(e.target.value)} /></label>
    <p className="hint">Shown with the item on the order, kitchen display and kitchen slip.</p>
    {qty > 1 && <label className="check"><input type="checkbox" checked={one} onChange={e => setOne(e.target.checked)} /> Apply to just one of these {qty} items</label>}
    <div className="sheet-actions"><button type="button" className="btn ghost" onClick={onClose}>Cancel</button><button type="button" className="btn" onClick={() => onSave('', false)}>Remove note</button><button className="btn primary">Save note</button></div>
  </form></Dialog>;
}

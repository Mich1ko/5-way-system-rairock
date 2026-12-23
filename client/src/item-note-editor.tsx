import { useState } from 'react';
import { Dialog } from './shared/ui';

// Common instructions, one tap each. Picking one in a `one` group replaces the other (nothing is both rare and well done).
const GROUPS: { label: string; one: boolean; options: string[] }[] = [
  { label: 'Spice', one: true, options: ['Not spicy', 'Mild', 'Spicy', 'Extra spicy'] },
  { label: 'Doneness', one: true, options: ['Rare', 'Medium rare', 'Medium', 'Medium well', 'Well done'] },
  { label: 'Other', one: false, options: ['No onions', 'No garlic', 'Sauce on the side', 'Less ice', 'Less sugar', 'Take out'] },
];
const parts = (note: string) => note.split(',').map(p => p.trim()).filter(Boolean);

export default function ItemNoteEditor({ name, qty, initial = '', onClose, onSave }: {
  name: string; qty: number; initial?: string; onClose: () => void; onSave: (note: string, one: boolean) => void;
}) {
  const [note, setNote] = useState(initial), [one, setOne] = useState(false);
  const picked = parts(note);
  const toggle = (group: (typeof GROUPS)[number], option: string) => {
    const rest = picked.filter(p => p !== option && !(group.one && group.options.includes(p)));
    const next = (picked.includes(option) ? rest : [...rest, option]).join(', ');
    if (next.length <= 300) setNote(next);
  };
  return <Dialog title={`Note for ${name}`} onClose={onClose}><form onSubmit={e => { e.preventDefault(); onSave(note.trim(), one); }}>
    <label>Preparation note (optional)<textarea autoFocus maxLength={300} rows={3} placeholder="For example: no onions, sauce on the side" value={note} onChange={e => setNote(e.target.value)} /></label>
    <div className="quick-notes">{GROUPS.map(g => <div key={g.label} role="group" aria-label={g.label}><span>{g.label}</span>{g.options.map(o => <button type="button" key={o} className={`chip ${picked.includes(o) ? 'active' : ''}`} aria-pressed={picked.includes(o)} onClick={() => toggle(g, o)}>{o}</button>)}</div>)}</div>
    <p className="hint">Shown with the item on the order, kitchen display and kitchen slip.</p>
    {qty > 1 && <label className="check"><input type="checkbox" checked={one} onChange={e => setOne(e.target.checked)} /> Apply to just one of these {qty} items</label>}
    <div className="sheet-actions"><button type="button" className="btn ghost" onClick={onClose}>Cancel</button><button type="button" className="btn" onClick={() => onSave('', false)}>Remove note</button><button className="btn primary">Save note</button></div>
  </form></Dialog>;
}

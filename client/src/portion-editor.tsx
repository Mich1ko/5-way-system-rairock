import React, { FormEvent, useEffect, useRef, useState } from 'react';
import { api } from './shared/api';
import { portionDetails, portionGrams, unusualWeight, weightRate, ratePrice, PortionDetails } from '../../sale-portions.js';
import NumberKeypad from './number-keypad';
import { useKeypadFields } from './keypad-fields';

type Piece = { id: number; grams: number };

// `taken`: pieces already on this order. `saved`: the line is on a sent order, where a picked piece keeps its weight.
export default function PortionEditor({ item, initial, taken = [], saved = false, onSave, onClose }: {
  taken?: number[]; saved?: boolean;
  item: { id?: number; name: string; pricing_mode?: string; price_cents: number };
  initial?: Partial<PortionDetails>;
  onSave: (details: PortionDetails) => void;
  onClose: () => void;
}) {
  const [weight, setWeight] = useState(String(initial?.weight_value ?? ''));
  // A dish with a rate per 100 g prices itself from the weight.
  const rate = weightRate(item);
  const [unit, setUnit] = useState(initial?.weight_unit ?? (rate !== null ? 'g' : ''));
  const [price, setPrice] = useState(initial?.unit_price_cents != null ? (initial.unit_price_cents / 100).toFixed(2) : '');
  const [error, setError] = useState('');
  // Grams the waiter already confirmed as unusual, so the question is asked once.
  const [confirmed, setConfirmed] = useState<number | null>(null);
  // Fish weighed piece by piece when it came in: tapping the piece fills in its weight. Typing one instead still works.
  const [pieces, setPieces] = useState<Piece[]>([]), [piece, setPiece] = useState<number | null>(initial?.piece_id ?? null);
  const locked = saved && initial?.piece_id != null;
  useEffect(() => {
    if (item.id == null || saved) return;
    let open = true;
    api<{ pieces: Piece[] }>(`/api/menu-pieces/${item.id}`).then(r => { if (open) setPieces(r.pieces); }).catch(() => {});
    return () => { open = false; };
  }, [item.id, saved]);
  const free = pieces.filter(p => p.id === initial?.piece_id || !taken.includes(p.id));
  // The weight is done, so the keypad moves on to the price.
  const priceBox = useRef<HTMLInputElement>(null);
  const choose = (p: Piece) => { setPiece(p.id); setWeight(String(p.grams)); setUnit('g'); setError(''); if (rate === null) { setActive('price'); priceBox.current?.focus(); } };
  const { bind, keypad, setActive } = useKeypadFields({
    weight: { label: 'Weight', value: weight, onChange: value => { if (!locked) { setWeight(value); setPiece(null); } }, decimals: 3 },
    price: { label: 'Portion price', value: price, onChange: setPrice, decimals: 2 },
  }, locked && rate === null ? 'price' : 'weight');
  const grams = Number(weight) > 0 && unit ? portionGrams(Number(weight), unit) : null;
  // A line already on the order keeps its price until its weight changes.
  const unchanged = initial?.unit_price_cents != null && Number(weight) === initial.weight_value && unit === initial.weight_unit;
  const ratedCents = rate === null || grams === null ? null : unchanged ? initial!.unit_price_cents! : ratePrice(rate, Number(weight), unit);
  const finalPrice = rate === null ? price : ratedCents === null ? '' : (ratedCents / 100).toFixed(2);
  const gramsText = grams === null ? '' : `${grams.toLocaleString('en-PH')} g`;
  function submit(e: FormEvent) {
    e.preventDefault();
    try {
      if (!weight.trim() || !(Number(weight) > 0)) throw new Error('Enter the weight from the scale');
      if (!unit) throw new Error('Choose g or kg for the weight');
      if (rate === null && !/^\d+(?:\.\d{1,2})?$/.test(price)) throw new Error('Enter a valid price with at most 2 decimal places');
      const details = portionDetails(item, {
        manualPrice: true, unitPriceCents: Math.round(Number(finalPrice) * 100),
        weightValue: Number(weight), weightUnit: unit,
      }, initial);
      if (grams !== null && piece === null && unusualWeight(grams) && confirmed !== grams) {
        setConfirmed(grams);
        throw new Error(`${gramsText} is unusual for one order. Check g or kg, then press the button again to keep it.`);
      }
      onSave({ ...details, piece_id: piece });
    } catch (e) { setError((e as Error).message); }
  }
  return <form className="portion-form" onSubmit={submit}>
    <p>{item.name}</p>
    <p className="hint">{rate === null ? 'Enter the weight from the scale, choose g or kg, then enter the final price for this portion.' : `₱${(rate / 100).toFixed(2)} per 100 g. Enter the weight from the scale and check g or kg; the price is worked out for you.`} The weight is taken out of stock.</p>
    {free.length > 0 && <fieldset className="portion-pieces"><legend>Pick the piece</legend><div>{free.map(p => <button type="button" key={p.id} className={`chip ${piece === p.id ? 'active' : ''}`} aria-pressed={piece === p.id} onClick={() => choose(p)}>{p.grams.toLocaleString('en-PH')} g</button>)}</div></fieldset>}
    {locked && <p className="hint">This is one weighed piece, so its weight stays. To sell another piece, remove this line and add it again.</p>}
    <div className="portion-weight">
      <label>Weight<input aria-label="Weight" autoFocus={!locked} readOnly={locked} placeholder="Enter weight" {...bind('weight')} /></label>
      <fieldset className="portion-unit"><legend>Unit</legend><div className="portion-unit-options two">{[['g', 'g'], ['kg', 'kg']].map(([value, label]) => <label key={value}><input type="radio" name="portion-unit" value={value} checked={unit === value} disabled={locked} onChange={() => { setUnit(value); setPiece(null); }} /><span>{label}</span></label>)}</div></fieldset>
    </div>
    {rate === null ? <label>Final portion price (₱)<input ref={priceBox} autoFocus={locked} required placeholder="Enter price" {...bind('price')} /></label>
      : <label>Final portion price (₱)<input aria-label="Final portion price (₱)" readOnly tabIndex={-1} placeholder="From the weight" value={finalPrice} /></label>}
    <p className="portion-echo" aria-live="polite">{grams !== null ? `${gramsText} of ${item.name}${finalPrice ? ` · ₱${finalPrice}` : ''}` : 'Weight and unit are required.'}</p>
    <NumberKeypad {...keypad}/>
    <p className="status error" role="alert">{error}</p>
    <div className="sheet-actions"><button type="button" className="btn" onClick={onClose}>Cancel</button><button className="btn primary">{initial ? 'Save portion' : 'Add portion'}</button></div>
  </form>;
}

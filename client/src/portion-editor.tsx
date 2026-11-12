import React, { FormEvent, useState } from 'react';
import { portionDetails, portionGrams, unusualWeight, PortionDetails } from '../../sale-portions.js';
import NumberKeypad from './number-keypad';
import { useKeypadFields } from './keypad-fields';

export default function PortionEditor({ item, initial, onSave, onClose }: {
  item: { name: string; pricing_mode?: string; price_cents: number };
  initial?: Partial<PortionDetails>;
  onSave: (details: PortionDetails) => void;
  onClose: () => void;
}) {
  const [weight, setWeight] = useState(String(initial?.weight_value ?? ''));
  const [unit, setUnit] = useState(initial?.weight_unit ?? '');
  const [price, setPrice] = useState(initial?.unit_price_cents != null ? (initial.unit_price_cents / 100).toFixed(2) : '');
  const [error, setError] = useState('');
  // Grams the waiter already confirmed as unusual, so the question is asked once.
  const [confirmed, setConfirmed] = useState<number | null>(null);
  const { bind, keypad } = useKeypadFields({
    weight: { label: 'Weight', value: weight, onChange: setWeight, decimals: 3 },
    price: { label: 'Portion price', value: price, onChange: setPrice, decimals: 2 },
  }, 'weight');
  const grams = Number(weight) > 0 && unit ? portionGrams(Number(weight), unit) : null;
  const gramsText = grams === null ? '' : `${grams.toLocaleString('en-PH')} g`;
  function submit(e: FormEvent) {
    e.preventDefault();
    try {
      if (!weight.trim() || !(Number(weight) > 0)) throw new Error('Enter the weight from the scale');
      if (!unit) throw new Error('Choose g or kg for the weight');
      if (!/^\d+(?:\.\d{1,2})?$/.test(price)) throw new Error('Enter a valid price with at most 2 decimal places');
      const details = portionDetails(item, {
        manualPrice: true, unitPriceCents: Math.round(Number(price) * 100),
        weightValue: Number(weight), weightUnit: unit,
      });
      if (grams !== null && unusualWeight(grams) && confirmed !== grams) {
        setConfirmed(grams);
        throw new Error(`${gramsText} is unusual for one order. Check g or kg, then press the button again to keep it.`);
      }
      onSave(details);
    } catch (e) { setError((e as Error).message); }
  }
  return <form className="portion-form" onSubmit={submit}>
    <p>{item.name}</p>
    <p className="hint">Enter the weight from the scale, choose g or kg, then enter the final price for this portion. The weight is taken out of stock.</p>
    <div className="portion-weight">
      <label>Weight<input aria-label="Weight" autoFocus placeholder="Enter weight" {...bind('weight')} /></label>
      <fieldset className="portion-unit"><legend>Unit</legend><div className="portion-unit-options two">{[['g', 'g'], ['kg', 'kg']].map(([value, label]) => <label key={value}><input type="radio" name="portion-unit" value={value} checked={unit === value} onChange={() => setUnit(value)} /><span>{label}</span></label>)}</div></fieldset>
    </div>
    <label>Final portion price (₱)<input required placeholder="Enter price" {...bind('price')} /></label>
    <p className="portion-echo" aria-live="polite">{grams !== null ? `${gramsText} of ${item.name}${price ? ` · ₱${price}` : ''}` : 'Weight and unit are required.'}</p>
    <NumberKeypad {...keypad}/>
    <p className="status error" role="alert">{error}</p>
    <div className="sheet-actions"><button type="button" className="btn" onClick={onClose}>Cancel</button><button className="btn primary">{initial ? 'Save portion' : 'Add portion'}</button></div>
  </form>;
}

import React, { FormEvent, useState } from 'react';
import { portionDetails, PortionDetails } from '../../sale-portions.js';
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
  const { bind, keypad } = useKeypadFields({
    weight: { label: 'Weight', value: weight, onChange: setWeight, decimals: 3 },
    price: { label: 'Portion price', value: price, onChange: setPrice, decimals: 2 },
  }, 'price');
  function submit(e: FormEvent) {
    e.preventDefault();
    try {
      if (!/^\d+(?:\.\d{1,2})?$/.test(price)) throw new Error('Enter a valid price with at most 2 decimal places');
      const details = portionDetails(item, {
        manualPrice: true, unitPriceCents: Math.round(Number(price) * 100),
        weightValue: weight.trim() ? Number(weight) : null, weightUnit: weight.trim() ? unit : null,
      });
      onSave(details);
    } catch (e) { setError((e as Error).message); }
  }
  return <form className="portion-form" onSubmit={submit}>
    <p>{item.name}</p>
    <p className="hint">Enter the final price for one portion. Weight and unit can be left blank. If you enter a weight, choose g or kg.</p>
    <div className="portion-weight">
      <label>Weight (optional)<input aria-label="Weight" placeholder="Enter weight" {...bind('weight')} /></label>
      <fieldset className="portion-unit"><legend>Unit (optional)</legend><div className="portion-unit-options">{[['', 'No unit'], ['g', 'g'], ['kg', 'kg']].map(([value, label]) => <label key={value}><input type="radio" name="portion-unit" value={value} checked={unit === value} onChange={() => setUnit(value)} /><span>{label}</span></label>)}</div></fieldset>
    </div>
    <label>Final portion price (₱)<input autoFocus required placeholder="Enter price" {...bind('price')} /></label>
    <NumberKeypad {...keypad}/>
    <p className="status error" role="alert">{error}</p>
    <div className="sheet-actions"><button type="button" className="btn" onClick={onClose}>Cancel</button><button className="btn primary">{initial ? 'Save portion' : 'Add portion'}</button></div>
  </form>;
}

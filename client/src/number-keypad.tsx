import React, { useRef } from 'react';
import './pos-tools.css';
import { dismissKeyboard } from './tablet-input';
import { numberPattern } from './keypad-fields';
import { flashKey } from './shared/key-press';

export default function NumberKeypad({ value, onChange, label, disabled = false, decimals = 2, target }: {
  value: string; onChange: (value: string) => void; label: string; disabled?: boolean;
  /** Decimal places allowed (0 = whole numbers only). */
  decimals?: number;
  /** When one keypad serves several fields, the name of the field it is typing into. */
  target?: string;
}) {
  const currentValue = useRef(value);
  currentValue.current = value;
  const press = (key: string) => {
    if (disabled) return;
    // Fields that use this keypad set inputMode="none"; keep them focused so the
    // highlighted field stays the keypad target. Only close a real tablet keyboard.
    const focused = document.activeElement;
    if (!(focused instanceof HTMLElement && focused.inputMode === 'none')) dismissKeyboard();
    const previous = currentValue.current;
    const next = key === 'Clear' ? '' : key === 'Backspace' ? previous.slice(0, -1)
      : key === '.' && !previous ? '0.' : previous + key;
    if (numberPattern(decimals).test(next)) {
      // Keep rapid presses in order, even before React renders the new value.
      currentValue.current = next;
      onChange(next);
    }
  };
  const keys = ['7', '8', '9', '4', '5', '6', '1', '2', '3', decimals > 0 ? '.' : '', '0', 'Backspace', 'Clear'];
  return <div className="number-keypad" role="group" aria-label={label}>
    {target && <p className="keypad-target-label" aria-live="polite">Typing: <strong>{target}</strong></p>}
    {keys.map((key, i) => key === '' ? <span key={`blank-${i}`} aria-hidden="true" /> :
      <button key={key} type="button" disabled={disabled} className={key === 'Clear' ? 'keypad-clear' : ''}
        onPointerDown={e => {
          // A second finger landing before the first lifts is a key too, so fast two-thumb typing loses nothing.
          if (e.button !== 0 || disabled) return;
          e.preventDefault();
          flashKey(e.currentTarget);
          press(key);
        }}
        // Pointer presses are handled immediately above; keyboard and assistive clicks still work.
        onClick={e => { if (e.detail === 0) press(key); }} aria-label={key === 'Backspace' ? 'Backspace' : key}>
        {key === 'Backspace' ? '⌫' : key}
      </button>)}
  </div>;
}

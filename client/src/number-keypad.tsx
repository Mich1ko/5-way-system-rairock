import React, { useRef } from 'react';
import './pos-tools.css';
import { dismissKeyboard } from './tablet-input';

export default function NumberKeypad({ value, onChange, label, disabled = false }: {
  value: string; onChange: (value: string) => void; label: string; disabled?: boolean;
}) {
  const currentValue = useRef(value);
  currentValue.current = value;
  const press = (key: string) => {
    if (disabled) return;
    dismissKeyboard();
    const previous = currentValue.current;
    const next = key === 'Clear' ? '' : key === 'Backspace' ? previous.slice(0, -1)
      : key === '.' && !previous ? '0.' : previous + key;
    if (/^\d*(\.\d{0,2})?$/.test(next)) {
      // Keep rapid presses in order, even before React renders the new value.
      currentValue.current = next;
      onChange(next);
    }
  };
  return <div className="number-keypad" role="group" aria-label={label}>
    {['7', '8', '9', '4', '5', '6', '1', '2', '3', '.', '0', 'Backspace', 'Clear'].map(key =>
      <button key={key} type="button" disabled={disabled} className={key === 'Clear' ? 'keypad-clear' : ''}
        onPointerDown={e => {
          if (!e.isPrimary || e.button !== 0 || disabled) return;
          e.preventDefault();
          press(key);
        }}
        // Pointer presses are handled immediately above; keyboard and assistive clicks still work.
        onClick={e => { if (e.detail === 0) press(key); }} aria-label={key === 'Backspace' ? 'Backspace' : key}>
        {key === 'Backspace' ? '⌫' : key}
      </button>)}
  </div>;
}

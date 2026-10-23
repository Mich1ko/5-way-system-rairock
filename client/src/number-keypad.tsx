import React from 'react';
import './pos-tools.css';

export default function NumberKeypad({ value, onChange, label, disabled = false }: {
  value: string; onChange: (value: string) => void; label: string; disabled?: boolean;
}) {
  const press = (key: string) => {
    if (key === 'Clear') return onChange('');
    if (key === 'Backspace') return onChange(value.slice(0, -1));
    if (key === '.' && value.includes('.')) return;
    const next = key === '.' && !value ? '0.' : value + key;
    if (/^\d*(\.\d{0,2})?$/.test(next)) onChange(next);
  };
  return <div className="number-keypad" role="group" aria-label={label}>
    {['7', '8', '9', '4', '5', '6', '1', '2', '3', '.', '0', 'Backspace', 'Clear'].map(key =>
      <button key={key} type="button" disabled={disabled} className={key === 'Clear' ? 'keypad-clear' : ''}
        onPointerDown={e => e.preventDefault()} onClick={() => press(key)} aria-label={key === 'Backspace' ? 'Backspace' : key}>
        {key === 'Backspace' ? '⌫' : key}
      </button>)}
  </div>;
}

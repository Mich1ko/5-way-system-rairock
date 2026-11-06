import { useState } from 'react';

export type KeypadFieldSpec = { label: string; value: string; onChange: (value: string) => void; decimals?: number };

/**
 * One on-screen keypad for every number field in a form.
 *
 * Spread `bind(key)` on each <input>. Tapping a field makes the keypad type into it, and
 * inputMode="none" keeps the tablet's own keyboard from opening. Pass the result's
 * `keypad` props to <NumberKeypad {...keypad} />.
 */
export function useKeypadFields<F extends Record<string, KeypadFieldSpec>, K extends keyof F & string = keyof F & string>(fields: F, initial: K) {
  const [active, setActive] = useState<keyof F & string>(initial);
  const current = fields[active];
  const bind = (key: keyof F & string) => ({
    type: 'text' as const,
    inputMode: 'none' as const,
    autoComplete: 'off',
    'data-keypad-target': active === key ? 'true' : undefined,
    className: active === key ? 'keypad-target' : undefined,
    value: fields[key].value,
    onFocus: () => setActive(key),
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => {
      // Physical keyboards still work; keep the same rules as the keypad.
      if (numberPattern(fields[key].decimals ?? 2).test(e.target.value)) fields[key].onChange(e.target.value);
    },
  });
  return {
    active, setActive, bind,
    keypad: { value: current.value, onChange: current.onChange, decimals: current.decimals ?? 2, label: `${current.label} keypad`, target: current.label },
  };
}

export function numberPattern(decimals: number) {
  return decimals > 0 ? new RegExp(`^\\d*(\\.\\d{0,${decimals}})?$`) : /^\d*$/;
}

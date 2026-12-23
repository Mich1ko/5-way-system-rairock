import { startTransition, useEffect, useRef, useState, type InputHTMLAttributes } from 'react';

// A search box that shows each letter at once. The list it filters follows after a very short pause: redrawing a long
// list (the whole menu, the stock book) on every letter made each key wait for it.
const PAUSE_MS = 120;
export function SearchInput({ value, onSearch, ...rest }: { value: string; onSearch: (text: string) => void } & Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'>) {
  const [text, setText] = useState(value), sent = useRef<string[]>([]), current = useRef(value), timer = useRef<number | undefined>(undefined);
  current.current = value;
  useEffect(() => {
    const mine = sent.current.indexOf(value);
    if (mine >= 0) { sent.current.splice(0, mine + 1); return; }
    // Cleared or changed from outside (a Clear button, another category).
    window.clearTimeout(timer.current); sent.current = []; setText(value);
  }, [value]);
  // Until the list matches the box, taps on it are held off: it is about to move under the finger.
  useEffect(() => { document.documentElement.toggleAttribute('data-searching', text !== value); }, [text, value]);
  useEffect(() => () => { window.clearTimeout(timer.current); document.documentElement.removeAttribute('data-searching'); }, []);
  const change = (next: string) => {
    setText(next); window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      if (next !== current.current) sent.current.push(next);
      startTransition(() => onSearch(next));
    }, PAUSE_MS);
  };
  return <input {...rest} value={text} onChange={e => change(e.target.value)}/>;
}

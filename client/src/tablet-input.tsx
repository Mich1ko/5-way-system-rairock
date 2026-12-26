import { useEffect, useState } from 'react';

function editable(target: EventTarget | null): target is HTMLInputElement | HTMLTextAreaElement {
  return target instanceof HTMLTextAreaElement || target instanceof HTMLInputElement &&
    !['button', 'submit', 'reset', 'checkbox', 'radio', 'range', 'file', 'color', 'hidden'].includes(target.type);
}

export function dismissKeyboard() {
  if (editable(document.activeElement)) document.activeElement.blur();
}

// Enter finishes an amount, never an order/payment. Multiline notes and sign-in
// keep their usual Enter behavior. A separate Done button covers keyboards
// whose numeric layout has no return key (including some iPad keyboards).
export default function TabletInput() {
  const [typing, setTyping] = useState(false);
  useEffect(() => {
    const root = document.documentElement, viewport = window.visualViewport;
    let frame = 0;
    const update = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const touch = matchMedia('(pointer: coarse)').matches;
        const focused = editable(document.activeElement) && document.activeElement.inputMode !== 'none';
        setTyping(touch && focused);
        // Keep dialogs and Done inside the visible area on Safari as well as
        // Android. Ignore pinch zoom: magnifying the page must still work.
        const unscaled = !viewport || Math.abs(viewport.scale - 1) < .05;
        const height = unscaled && viewport ? viewport.height : innerHeight;
        const top = unscaled && viewport ? viewport.offsetTop : 0;
        root.style.setProperty('--input-viewport-height', `${height}px`);
        root.style.setProperty('--input-viewport-top', `${top}px`);
        root.style.setProperty('--input-viewport-bottom', `${Math.max(0, innerHeight - height - top)}px`);
        root.toggleAttribute('data-touch-typing', touch && focused);
      });
    };
    const focus = (e: FocusEvent) => {
      if (editable(e.target)) {
        const field = e.target;
        if (!field.enterKeyHint && field instanceof HTMLInputElement && field.type !== 'password') field.enterKeyHint = 'done';
        if (field instanceof HTMLInputElement && field.type === 'number' && !field.inputMode) field.inputMode = 'decimal';
      }
      update();
    };
    const enter = (e: KeyboardEvent) => {
      if (e.key !== 'Enter' || e.isComposing || e.keyCode === 229 || e.ctrlKey || e.altKey || e.metaKey || e.shiftKey) return;
      const field = e.target;
      if (!(field instanceof HTMLInputElement) || field.type === 'password') return;
      if (field.closest('.pin-form, .cashier-stock-code')) return; // signing in, or opening Stock: Done opens it
      // The on-screen keyboard switches the tablet's own off (inputmode none) and keeps the box's kind in kbMode.
      if (field.type === 'number' || field.type === 'search' || ['numeric', 'decimal', 'none'].includes(field.dataset.kbMode ?? field.inputMode)) {
        e.preventDefault();
        e.stopPropagation();
        field.blur();
      }
    };
    document.addEventListener('focusin', focus);
    document.addEventListener('focusout', update);
    document.addEventListener('keydown', enter, true);
    window.addEventListener('resize', update);
    viewport?.addEventListener('resize', update);
    viewport?.addEventListener('scroll', update);
    update();
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener('focusin', focus);
      document.removeEventListener('focusout', update);
      document.removeEventListener('keydown', enter, true);
      window.removeEventListener('resize', update);
      viewport?.removeEventListener('resize', update);
      viewport?.removeEventListener('scroll', update);
      root.removeAttribute('data-touch-typing');
      ['height', 'top', 'bottom'].forEach(key => root.style.removeProperty(`--input-viewport-${key}`));
    };
  }, []);
  return typing ? <button type="button" className="typing-done btn" aria-label="Done typing" onPointerDown={e => {
    if (!e.isPrimary || e.button !== 0) return;
    // WebKit can suppress click after cancelling a touch pointerdown. Dismiss
    // immediately, before that compatibility-click difference matters.
    e.preventDefault();
    dismissKeyboard();
  }} onClick={dismissKeyboard}>Done typing ✓</button> : null;
}

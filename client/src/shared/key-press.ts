// Lights a key up the moment it's touched. Tablets hold back the normal :active colour while they decide whether a
// touch is a tap or a scroll, which makes a keypad feel slow even when it isn't.
export function flashKey(key: HTMLElement) {
  key.classList.add('key-down');
  window.setTimeout(() => key.classList.remove('key-down'), 110);
}

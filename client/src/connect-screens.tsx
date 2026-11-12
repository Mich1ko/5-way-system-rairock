import { useEffect, useRef, useState } from 'react';
import qrcode from 'qrcode-generator';
import './connect-screens.css';

export function MoreMenu({ items }: { items: { label: string; onClick: () => void; danger?: boolean }[] }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => { if (!box.current?.contains(event.target as Node)) setOpen(false); };
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') { setOpen(false); box.current?.querySelector('button')?.focus(); } };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', escape);
    return () => { document.removeEventListener('pointerdown', outside); document.removeEventListener('keydown', escape); };
  }, [open]);
  return <div className="more-menu" ref={box}>
    <button type="button" className="btn small" aria-expanded={open} onClick={() => setOpen(!open)}>More <span aria-hidden="true">▾</span></button>
    {open && <div className="more-list">{items.map(item => <button type="button" key={item.label} className={item.danger ? 'danger' : ''} onClick={() => { setOpen(false); item.onClick(); }}>{item.label}</button>)}</div>}
  </div>;
}

function screenUrl(address: string, screen: string) {
  try {
    const url = new URL(address);
    if (!['http:', 'https:'].includes(url.protocol) || ['localhost', '127.0.0.1', '::1', '[::1]'].includes(url.hostname) || url.username || url.password) return '';
    return `${url.origin}/rairock/${screen}`;
  } catch { return ''; }
}

const SCREEN_LABEL = { waiter: 'Waiter', kitchen: 'Kitchen', pos: 'Cashier', admin: 'Admin' } as const;

export function ConnectScreens({ onClose, loadAddress }: { onClose: () => void; loadAddress: () => Promise<{ lanUrl: string | null }> }) {
  const local = ['localhost', '127.0.0.1', '::1', '[::1]'].includes(location.hostname);
  const [address, setAddress] = useState(local ? '' : location.origin);
  const [loading, setLoading] = useState(local);
  const [screen, setScreen] = useState<'waiter' | 'kitchen' | 'pos' | 'admin'>('waiter');
  const dialog = useRef<HTMLElement>(null);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    dialog.current?.querySelector<HTMLButtonElement>('button')?.focus();
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); };
    window.addEventListener('keydown', escape);
    return () => { window.removeEventListener('keydown', escape); previous?.focus(); };
  }, [onClose]);
  useEffect(() => {
    if (!local) return;
    let active = true;
    loadAddress().then(result => { if (active) setAddress(result.lanUrl ?? ''); }).catch(() => {}).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);
  const url = screenUrl(address, screen);
  let svg = '';
  if (url) {
    try { const qr = qrcode(0, 'M'); qr.addData(url); qr.make(); svg = qr.createSvgTag({ cellSize: 6, margin: 4, scalable: true }); } catch { /* Show the editable address if it cannot be encoded. */ }
  }
  return <div className="dialog-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}>
    <section className="sheet connect-screens" role="dialog" aria-modal="true" aria-label="Connect RaiRock devices" ref={dialog}>
      <h2>Connect RaiRock devices</h2>
      <div className="connect-choices" role="group" aria-label="RaiRock screen">{(['waiter', 'kitchen', 'pos', 'admin'] as const).map(value => <button type="button" className={`chip ${screen === value ? 'active' : ''}`} aria-pressed={screen === value} key={value} onClick={() => setScreen(value)}>{SCREEN_LABEL[value]}</button>)}</div>
      {loading ? <p role="status">Finding the server’s Wi-Fi address…</p> : <>
        {svg ? <><div className="connect-qr" role="img" aria-label={`QR code for RaiRock ${screen}`} dangerouslySetInnerHTML={{ __html: svg }} /><p className="connect-url"><a href={url} target="_blank" rel="noreferrer">{url}</a></p></> : <p className="status warn">Enter the server’s Wi-Fi address below to create a QR code.</p>}
        <ol className="connect-steps"><li>Connect the other device to the same Wi-Fi as the RaiRock server.</li><li>Scan the QR code with its camera and open the link.</li><li>{screen === 'admin' ? 'Sign in with the RaiRock admin password.' : `Sign in with the RaiRock ${SCREEN_LABEL[screen].toLowerCase()} PIN.`}</li></ol>
        <label>Server address<input type="url" value={address} placeholder="http://192.168.1.20:3001" onChange={event => setAddress(event.target.value)} /></label>
        <p className="hint">Keep the RaiRock server running. If the address is incorrect, enter its Wi-Fi address and port.</p>
      </>}
      <div className="sheet-actions"><button type="button" className="btn primary" onClick={onClose}>Done</button></div>
    </section>
  </div>;
}

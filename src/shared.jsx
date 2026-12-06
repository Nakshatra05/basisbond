import { ArrowUpRight, CircleAlert, CircleCheck, LoaderCircle, X } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { explorer } from '../protocol/network.mjs';

export const repo = 'https://github.com/Nakshatra05/basisbond';
export const docs = `${repo}#readme`;
export const shorten = (address) => `${address.slice(0, 6)}…${address.slice(-4)}`;
export const when = (seconds) => new Intl.DateTimeFormat(undefined, {
  dateStyle: 'medium', timeStyle: 'short',
}).format(Number(seconds) * 1000);
export function usd(price, exact = false) {
  if (exact) {
    const whole = new Intl.NumberFormat('en-US').format(price / 100000000n);
    const fraction = String(price % 100000000n).padStart(8, '0').replace(/0+$/, '').padEnd(2, '0');
    return `$${whole}.${fraction}`;
  }
  return new Intl.NumberFormat('en-US', {
    currency: 'USD', style: 'currency', maximumFractionDigits: 2,
  }).format(Number(price) / 1e8);
}
export const sameAddress = (a, b) => Boolean(a && b && a.toLowerCase() === b.toLowerCase());

export function Brand() {
  return <a className="brand" href="/" aria-label="BasisBond home"><img src="/mark.svg" alt="" width="37" height="37" /><span>BasisBond<span className="brand-period">.</span></span></a>;
}

export function Network() {
  return <div className="network"><i aria-hidden="true" /> Ethereum Sepolia</div>;
}

export function OutLink({ href, children, className }) {
  return <a className={className} href={href} target="_blank" rel="noreferrer">{children}<ArrowUpRight size={15} aria-hidden="true" /></a>;
}

export function TxLink({ hash, children = 'View transaction' }) {
  return <OutLink href={`${explorer}/tx/${hash}`}>{children}</OutLink>;
}

export function Notice({ tone = 'neutral', children }) {
  const Icon = tone === 'error' ? CircleAlert : tone === 'success' ? CircleCheck : LoaderCircle;
  return <div className={`notice ${tone}`} role={tone === 'error' ? 'alert' : 'status'}>
    <Icon size={19} className={tone === 'neutral' ? 'spin' : ''} aria-hidden="true" /><div>{children}</div>
  </div>;
}

export function Modal({ title, eyebrow, children, onClose, locked }) {
  const ref = useRef(null);
  useEffect(() => {
    const dialog = ref.current;
    dialog.showModal();
    return () => dialog.close();
  }, []);

  return <dialog className="modal" ref={ref} aria-labelledby="dialog-title" onCancel={(event) => {
    event.preventDefault();
    if (!locked) onClose();
  }}>
    <div className="modal-header">
      <div>{eyebrow && <p className="mono eyebrow">{eyebrow}</p>}<h2 id="dialog-title">{title}</h2></div>
      <button className="button icon-button" aria-label="Close dialog" onClick={onClose} disabled={locked}><X size={21} /></button>
    </div>
    {children}
  </dialog>;
}

import { useEffect, useRef, type ReactNode } from 'react';
import {
  ArrowDownLeft, ArrowDownUp, ArrowUpRight, BookOpen, ChevronRight, ClipboardList, FileText, RotateCcw, Wallet,
} from 'lucide-react';
import { dateLabel, labels, money, type Entry, type Kind } from './model';

const icons = {
  cash_sale: ArrowDownLeft,
  credit_sale: FileText,
  expense: ArrowUpRight,
  bill: ClipboardList,
  receipt: ArrowDownLeft,
  payment: ArrowUpRight,
  transfer: ArrowDownUp,
  opening: Wallet,
  reversal: RotateCcw,
};

export function Brand() {
  return <div className="brand"><span className="brand-symbol"><BookOpen size={21} strokeWidth={2.5} /></span><span>Folio<span className="brand-period">.</span></span></div>;
}

export function KindMark({ kind }: { kind: Kind }) {
  const Icon = icons[kind];
  return <span className={'kind-icon kind-' + kind}><Icon size={17} strokeWidth={2} /></span>;
}

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return <div className="empty"><span className="empty-icon"><ClipboardList size={22} /></span><strong>{title}</strong>{children && <p>{children}</p>}</div>;
}

export function EntryTable({ entries, currency, onOpen }: { entries: Entry[]; currency: string; onOpen: (entry: Entry) => void }) {
  if (!entries.length) return <Empty title="No transactions found">Transactions appear here after they are posted.</Empty>;
  return <div className="table-scroll"><table className="entry-table">
    <thead><tr><th>Transaction</th><th>Type</th><th>Date</th><th className="align-right">Amount</th><th aria-label="Details" /></tr></thead>
    <tbody>{entries.map(entry => <tr key={entry.id}>
      <td><button className="row-name" onClick={() => onOpen(entry)}>
        <KindMark kind={entry.kind} />
        <span><strong>{entry.description}</strong><small>{[entry.contact, entry.reference].filter(Boolean).join(' · ') || 'Journal #' + entry.id}</small></span>
      </button></td>
      <td><span className={'pill pill-' + entry.kind}>{labels[entry.kind]}</span></td>
      <td className="nowrap secondary">{dateLabel(entry.date, { month: 'short', day: 'numeric' })}</td>
      <td className="align-right amount nowrap">{money(entry.amount, currency, true)}</td>
      <td><button className="icon-button row-link" aria-label={'View ' + entry.description} onClick={() => onOpen(entry)}><ChevronRight size={17} /></button></td>
    </tr>)}</tbody>
  </table></div>;
}

export function Modal({ title, subtitle, children, onClose }: { title: string; subtitle?: string; children: ReactNode; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return <dialog ref={ref} aria-labelledby="modal-title" onCancel={event => { event.preventDefault(); onClose(); }}
    onClick={event => { if (event.target === event.currentTarget) onClose(); }}>
    <div className="modal-content">
      <header className="modal-heading">
        <div><h2 id="modal-title">{title}</h2>{subtitle && <p>{subtitle}</p>}</div>
        <button className="icon-button close-button" onClick={onClose} aria-label="Close dialog">×</button>
      </header>
      {children}
    </div>
  </dialog>;
}

export function Field({ label, children, wide }: { label: string; children: ReactNode; wide?: boolean }) {
  return <label className={'field' + (wide ? ' wide' : '')}><span>{label}</span>{children}</label>;
}

export function initials(name: string) {
  return name.trim().split(/\s+/).slice(0, 2).map(part => part[0].toUpperCase()).join('');
}

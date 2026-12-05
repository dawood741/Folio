import { useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Check, RotateCcw } from 'lucide-react';
import { api, abs, dateLabel, decimal, labels, money, type Contact, type Entry, type Kind, type Workspace } from './model';
import { Field, KindMark, Modal } from './ui';

type EntryKind = Exclude<Kind, 'reversal'>;
type Close = { onClose: () => void };
type Save = { onSaved: (message: string) => Promise<void> };

function ActionForm({ children, label, success, path, requestKey, onSaved, onClose }: Close & Save & {
  children: ReactNode; label: string; success: string; path: string; requestKey?: React.RefObject<string | null>;
}) {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  const lastRequest = useRef('');
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (inFlight.current) return;
    const fields = Object.fromEntries(new FormData(event.currentTarget).entries());
    const body = JSON.stringify({ ...fields, ...(fields.liquid ? { liquid: true } : {}) });
    if (requestKey && lastRequest.current !== body) {
      requestKey.current = crypto.randomUUID();
      lastRequest.current = body;
    }
    inFlight.current = true;
    setBusy(true);
    setError('');
    try {
      await api(path, { method: 'POST', body, headers: requestKey ? { 'Idempotency-Key': requestKey.current! } : {} });
      await onSaved(success);
    } catch (problem) {
      setError((problem as Error).message);
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }
  return <form onSubmit={submit}><div className="form-grid">{children}</div>
    {error && <p className="form-error" role="alert">{error}</p>}
    <footer className="modal-actions"><button className="button secondary-button" type="button" onClick={onClose}>Cancel</button>
      <button className="button primary-button" disabled={busy}><Check size={17} />{busy ? 'Saving…' : label}</button></footer>
  </form>;
}

export function TransactionForm({ ws, initialKind, initialDocument, onClose, onSaved }: Close & Save & {
  ws: Workspace; initialKind?: EntryKind; initialDocument?: number;
}) {
  const [kind, setKind] = useState<EntryKind>(initialKind ?? 'cash_sale');
  const [account, setAccount] = useState('');
  const [documentId, setDocumentId] = useState(initialDocument ? String(initialDocument) : '');
  const key = useRef<string | null>(null);
  const payment = kind === 'receipt' || kind === 'payment';
  const bill = kind === 'bill';
  const creditSale = kind === 'credit_sale';
  const opening = kind === 'opening';
  const liquid = ws.accounts.filter(item => item.liquid);
  const openingAccounts = ws.accounts.filter(item => ['asset', 'liability', 'equity'].includes(item.category) && item.role !== 'capital');
  const selectedRole = ws.accounts.find(item => String(item.id) === account)?.role;
  const contactKind = bill || kind === 'payment' || (opening && selectedRole === 'payable') ? 'supplier' : 'customer';
  const needsContact = bill || creditSale || (opening && (selectedRole === 'payable' || selectedRole === 'receivable'));
  const openDocuments = ws.documents.filter(item => item.kind === contactKind && BigInt(item.outstanding) > 0n);
  const selectedDocument = openDocuments.find(item => String(item.id) === documentId);
  const needsAccount = !(bill || creditSale);

  return <Modal title="New transaction" subtitle="Enter the details to post to your ledger." onClose={onClose}>
    <ActionForm path="/entries" label="Post transaction" success="Transaction posted" requestKey={key} onClose={onClose} onSaved={onSaved}>
      <Field label="Transaction type"><select name="kind" value={kind} onChange={event => {
        setKind(event.target.value as EntryKind); setDocumentId(''); setAccount('');
      }}>{Object.entries(labels).filter(([value]) => value !== 'reversal').map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></Field>
      <Field label="Transaction date"><input name="date" type="date" defaultValue={ws.today} required /></Field>
      {needsAccount && <Field label={kind === 'transfer' ? 'From account' : (kind === 'cash_sale' || kind === 'receipt') ? 'Deposit account' : opening ? 'Opening account' : 'Payment account'}>
        <select name="accountId" value={account} onChange={event => setAccount(event.target.value)} required>
          <option value="">Select an account</option>{(opening ? openingAccounts : liquid).map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select>
      </Field>}
      {kind === 'transfer' && <Field label="To account"><select name="toAccountId" required defaultValue="">
        <option value="">Select an account</option>{liquid.filter(item => String(item.id) !== account).map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
      </select></Field>}
      {needsContact && <Field label={contactKind === 'supplier' ? 'Supplier' : 'Customer'}>
        <select key={contactKind} name="contactId" required defaultValue=""><option value="">Select a {contactKind}</option>
          {ws.contacts.filter(contact => contact.kind === contactKind).map(contact => <option key={contact.id} value={contact.id}>{contact.name}</option>)}</select>
      </Field>}
      {needsContact && <Field label="Due date"><input name="dueDate" type="date" defaultValue={ws.today} required /></Field>}
      {payment && <Field label={kind === 'receipt' ? 'Open invoice' : 'Open bill'} wide>
        <select name="documentId" value={documentId} onChange={event => setDocumentId(event.target.value)} required>
          <option value="">Select {kind === 'receipt' ? 'an invoice' : 'a bill'}</option>
          {openDocuments.map(item => <option key={item.id} value={item.id}>{item.contact} · {item.reference || item.description} · {money(item.outstanding, ws.business.currency)}</option>)}
        </select>
        {selectedDocument && <small>Outstanding {money(selectedDocument.outstanding, ws.business.currency, true)}</small>}
      </Field>}
      {(bill || kind === 'expense') && <Field label="Expense account"><select name="categoryId" defaultValue={ws.accounts.find(item => item.role === 'expense')?.id}>
        {ws.accounts.filter(item => item.category === 'expense').map(item => <option value={item.id} key={item.id}>{item.name}</option>)}
      </select></Field>}
      <Field label={'Amount (' + ws.business.currency + ')'}><input name="amount" inputMode="decimal" placeholder="0.00" pattern="[0-9]+([.][0-9]{1,2})?" maxLength={15} required /></Field>
      <Field label="Reference (optional)"><input name="reference" placeholder="e.g. INV-1043" maxLength={64} /></Field>
      <Field label="Description" wide><input name="description" placeholder="What was this transaction for?" maxLength={160} required /></Field>
    </ActionForm>
  </Modal>;
}

export function ContactForm({ kind, onClose, onSaved }: Close & Save & { kind: Contact['kind'] }) {
  return <Modal title="New contact" onClose={onClose}>
    <ActionForm path="/contacts" label="Save contact" success="Contact added" onClose={onClose} onSaved={onSaved}>
      <Field label="Contact type"><select name="kind" defaultValue={kind}><option value="customer">Customer</option><option value="supplier">Supplier</option></select></Field>
      <Field label="Name"><input name="name" required maxLength={100} /></Field>
      <Field label="Email (optional)" wide><input name="email" type="email" maxLength={254} /></Field>
    </ActionForm>
  </Modal>;
}

export function AccountForm({ onClose, onSaved }: Close & Save) {
  const [category, setCategory] = useState('asset');
  return <Modal title="New account" onClose={onClose}>
    <ActionForm path="/accounts" label="Create account" success="Account added" onClose={onClose} onSaved={onSaved}>
      <Field label="Account code"><input name="code" inputMode="numeric" pattern="[0-9]{3,12}" placeholder="1020" required /></Field>
      <Field label="Account name"><input name="name" maxLength={100} required /></Field>
      <Field label="Category"><select name="category" value={category} onChange={event => setCategory(event.target.value)}>
        <option value="asset">Asset</option><option value="liability">Liability</option><option value="equity">Equity</option><option value="income">Income</option><option value="expense">Expense</option>
      </select></Field>
      {category === 'asset' && <label className="checkbox-field"><input type="checkbox" name="liquid" /> Cash or bank account</label>}
    </ActionForm>
  </Modal>;
}

export function EntryDetail({ entry, currency, onClose, onReverse }: Close & { entry: Entry; currency: string; onReverse: () => void }) {
  return <Modal title="Transaction details" subtitle={'Journal #' + entry.id + ' · ' + dateLabel(entry.date)} onClose={onClose}>
    <div className="detail-summary"><KindMark kind={entry.kind} /><div><strong>{entry.description}</strong><small>{labels[entry.kind]}{entry.contact ? ' · ' + entry.contact : ''}</small></div>
      <strong>{money(entry.amount, currency, true)}</strong></div>
    <dl className="detail-metadata"><div><dt>Reference</dt><dd>{entry.reference || '—'}</dd></div><div><dt>Posted by</dt><dd>{entry.actor}</dd></div>
      {entry.reversalOf && <div><dt>Reverses</dt><dd>Journal #{entry.reversalOf}</dd></div>}
      {entry.reversedBy && <div><dt>Reversed by entry</dt><dd>Journal #{entry.reversedBy} · {dateLabel(entry.reversedOn!)}</dd></div>}
    </dl>
    <div className="table-scroll detail-table"><table><thead><tr><th>Account</th><th className="align-right">Debit</th><th className="align-right">Credit</th></tr></thead>
      <tbody>{entry.lines.map((line, index) => <tr key={index}><td>{line.account}</td>
        <td className="align-right">{BigInt(line.amount) > 0n ? decimal(line.amount) : '—'}</td>
        <td className="align-right">{BigInt(line.amount) < 0n ? decimal(abs(BigInt(line.amount))) : '—'}</td>
      </tr>)}</tbody></table></div>
    <footer className="modal-actions">{!entry.reversedBy && !entry.reversalOf &&
      <button className="button danger-button" onClick={onReverse}><RotateCcw size={16} />Reverse transaction</button>}
      <button className="button secondary-button" onClick={onClose}>Close</button></footer>
  </Modal>;
}

export function ReversalForm({ entry, today, onSaved, onClose }: Close & Save & { entry: Entry; today: string }) {
  const key = useRef<string | null>(null);
  return <Modal title="Reverse transaction" subtitle={entry.description + ' · Journal #' + entry.id} onClose={onClose}>
    <ActionForm path={'/entries/' + entry.id + '/reverse'} label="Post reversal" success="Reversal posted" requestKey={key} onClose={onClose} onSaved={onSaved}>
      <Field label="Reversal date"><input name="date" type="date" min={entry.date} defaultValue={today < entry.date ? entry.date : today} required /></Field>
      <Field label="Reason" wide><textarea name="reason" rows={3} maxLength={160} required placeholder="Why is this entry being reversed?" /></Field>
    </ActionForm>
  </Modal>;
}

import { useEffect, useState, type FormEvent } from 'react';
import { ArrowLeft, ArrowUpRight, Download, Plus, Search, UserRound } from 'lucide-react';
import {
  abs, api, balanceFor, csv, dateLabel, decimal, labels, money, sum, type Account, type Contact, type Entry, type Workspace,
} from './model';
import { Empty, EntryTable, Field, initials } from './ui';

function exportEntries(entries: Entry[]) {
  csv('folio-transactions.csv', [['Date', 'Journal', 'Type', 'Description', 'Reference', 'Contact', 'Amount'],
    ...entries.map(entry => [entry.date, entry.id, labels[entry.kind], entry.description, entry.reference ?? '', entry.contact ?? '', decimal(entry.amount)])]);
}

export function Transactions({ ws, onOpen, initialSearch }: { ws: Workspace; onOpen: (entry: Entry) => void; initialSearch: boolean }) {
  const [query, setQuery] = useState('');
  const [kind, setKind] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const filtered = ws.entries.filter(entry =>
    (!kind || entry.kind === kind) && (!from || entry.date >= from) && (!to || entry.date <= to)
    && [entry.description, entry.contact ?? '', entry.reference ?? '', String(entry.id)].join(' ').toLowerCase().includes(query.trim().toLowerCase()));
  return <section className="panel">
    <div className="filter-toolbar">
      <label className="search-box"><Search size={17} /><input autoFocus={initialSearch} aria-label="Search transactions" placeholder="Search transactions" value={query} onChange={event => setQuery(event.target.value)} /></label>
      <select aria-label="Filter transaction type" value={kind} onChange={event => setKind(event.target.value)}><option value="">All types</option>
        {Object.entries(labels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select>
      <label className="toolbar-date">From <input type="date" value={from} onChange={event => setFrom(event.target.value)} /></label>
      <label className="toolbar-date">To <input type="date" min={from} value={to} onChange={event => setTo(event.target.value)} /></label>
      <button className="button secondary-button toolbar-end" onClick={() => exportEntries(filtered)}><Download size={16} />Export CSV</button>
    </div>
    <EntryTable entries={filtered} currency={ws.business.currency} onOpen={onOpen} />
    <div className="table-footer">{filtered.length} {filtered.length === 1 ? 'transaction' : 'transactions'}</div>
  </section>;
}

export function Accounts({ ws, onAdd, onOpen }: { ws: Workspace; onAdd: () => void; onOpen: (entry: Entry) => void }) {
  const [accountId, setId] = useState<number | null>(null);
  const current = ws.accounts.find(account => account.id === accountId);
  if (current) return <Statement title={current.name} details={'Account ' + current.code} onBack={() => setId(null)} ws={ws}
    rows={ws.entries.filter(entry => entry.lines.some(line => line.accountId === current.id))}
    movement={entry => balanceFor(current, sum(entry.lines.filter(line => line.accountId === current.id), line => line.amount).toString())}
    onOpen={onOpen} />;
  return <section className="panel">
    <div className="panel-heading"><div><h2>Chart of accounts</h2><p>{ws.accounts.length} accounts · {ws.business.currency}</p></div>
      <button className="button secondary-button" onClick={onAdd}><Plus size={17} />Add account</button></div>
    <div className="table-scroll"><table><thead><tr><th>Code</th><th>Account</th><th>Category</th><th className="align-right">Balance</th></tr></thead>
      <tbody>{ws.accounts.map(account => <tr key={account.id}><td className="secondary">{account.code}</td>
        <td><button className="text-button" onClick={() => setId(account.id)}>{account.name} <ArrowUpRight size={14} /></button></td>
        <td><span className="pill capitalize">{account.category}</span></td><td className="align-right amount">{money(balanceFor(account), ws.business.currency, true)}</td>
      </tr>)}</tbody></table></div>
  </section>;
}

function Statement({ title, details, rows, movement, ws, onBack, onOpen }: {
  title: string; details: string; rows: Entry[]; movement: (entry: Entry) => bigint; ws: Workspace; onBack: () => void; onOpen: (entry: Entry) => void;
}) {
  const [from, setFrom] = useState('');
  const [to, setTo] = useState(ws.asOf);
  let balance = 0n;
  const ordered = rows.slice().reverse().map(entry => {
    const change = movement(entry);
    balance += change;
    return { entry, change, balance };
  });
  const opening = ordered.filter(row => from && row.entry.date < from).at(-1)?.balance ?? 0n;
  const visible = ordered.filter(row => (!from || row.entry.date >= from) && (!to || row.entry.date <= to));
  const closing = visible.at(-1)?.balance ?? opening;
  return <section className="panel">
    <div className="panel-heading"><div><button className="text-button back-link" onClick={onBack}><ArrowLeft size={16} /> Back to list</button>
      <h2>{title}</h2><p>{details}</p></div>
      <button className="button secondary-button" onClick={() => csv('folio-statement.csv',
        [['Date', 'Transaction', 'Change', 'Balance'], ['', 'Opening balance', '', decimal(opening)],
          ...visible.map(row => [row.entry.date, row.entry.description, decimal(row.change), decimal(row.balance)]),
          ['', 'Closing balance', '', decimal(closing)]])}><Download size={16} />Export CSV</button>
    </div>
    <div className="filter-toolbar">
      <label className="toolbar-date">From <input type="date" max={to || ws.asOf} value={from} onChange={event => setFrom(event.target.value)} /></label>
      <label className="toolbar-date">To <input type="date" min={from} max={ws.asOf} value={to} onChange={event => setTo(event.target.value)} /></label>
    </div>
    <div className="table-scroll"><table><thead><tr><th>Date</th><th>Transaction</th><th className="align-right">Change</th><th className="align-right">Balance</th></tr></thead><tbody>
      <tr><td>—</td><td>Opening balance</td><td className="align-right">—</td><td className="align-right amount">{money(opening, ws.business.currency, true)}</td></tr>
      {visible.map(row => <tr key={row.entry.id}><td className="nowrap">{dateLabel(row.entry.date)}</td><td><button className="text-button" onClick={() => onOpen(row.entry)}>{row.entry.description}</button></td>
        <td className="align-right nowrap">{money(row.change, ws.business.currency, true)}</td><td className="align-right amount nowrap">{money(row.balance, ws.business.currency, true)}</td></tr>)}
    </tbody><tfoot><tr><th colSpan={3}>Closing balance</th><th className="align-right">{money(closing, ws.business.currency, true)}</th></tr></tfoot></table></div>
  </section>;
}

export function Contacts({ ws, onAdd, onPayment, onOpen }: {
  ws: Workspace; onAdd: (kind: Contact['kind']) => void; onPayment: (id: number, kind: 'receipt' | 'payment') => void; onOpen: (entry: Entry) => void;
}) {
  const [kind, setKind] = useState<Contact['kind']>('customer');
  const [selected, setSelected] = useState<number | null>(null);
  const selectedContact = ws.contacts.find(contact => contact.id === selected);
  const documents = ws.documents.filter(document => document.contactId === selected && BigInt(document.outstanding) > 0n);
  if (selectedContact) {
    const customer = selectedContact.kind === 'customer';
    const control = ws.accounts.find(account => account.role === (customer ? 'receivable' : 'payable'))!;
    return <div className="page-stack">
      <Statement title={selectedContact.name} details={selectedContact.email || (customer ? 'Customer' : 'Supplier')}
        ws={ws} rows={ws.entries.filter(entry => entry.contactId === selected)}
        movement={entry => balanceFor(control, sum(entry.lines.filter(line => line.accountId === control.id), line => line.amount).toString())}
        onOpen={onOpen} onBack={() => setSelected(null)} />
      <section className="panel"><div className="panel-heading"><h2>{customer ? 'Open invoices' : 'Open bills'}</h2></div>
        {!documents.length ? <Empty title="No outstanding balance" /> : <div className="table-scroll"><table><thead><tr><th>Reference</th><th>Due date</th><th className="align-right">Outstanding</th><th /></tr></thead>
          <tbody>{documents.map(document => <tr key={document.id}><td>{document.reference || document.description}</td><td>{dateLabel(document.dueDate)}</td>
            <td className="align-right amount">{money(document.outstanding, ws.business.currency, true)}</td><td className="align-right">
              <button className="button secondary-button compact-button" onClick={() => onPayment(document.id, customer ? 'receipt' : 'payment')}>Record payment</button></td></tr>)}</tbody></table></div>}
      </section>
    </div>;
  }

  const visible = ws.contacts.filter(contact => contact.kind === kind);
  return <section className="panel">
    <div className="panel-heading"><div className="tabs" aria-label="Contact type">
      <button className={kind === 'customer' ? 'selected' : ''} onClick={() => setKind('customer')}>Customers</button>
      <button className={kind === 'supplier' ? 'selected' : ''} onClick={() => setKind('supplier')}>Suppliers</button>
    </div><button className="button secondary-button" onClick={() => onAdd(kind)}><Plus size={17} />Add contact</button></div>
    {!visible.length ? <Empty title={kind === 'customer' ? 'No customers yet' : 'No suppliers yet'} /> :
      <div className="table-scroll"><table><thead><tr><th>Name</th><th>Email</th><th className="align-right">Outstanding</th></tr></thead><tbody>
      {visible.map(contact => <tr key={contact.id}><td><button className="row-name" onClick={() => setSelected(contact.id)}><span className="contact-avatar">{initials(contact.name) || <UserRound size={17} />}</span><strong>{contact.name}</strong></button></td>
        <td className="secondary">{contact.email || '—'}</td><td className="align-right amount">{money(sum(ws.documents.filter(doc => doc.contactId === contact.id), doc => doc.outstanding), ws.business.currency, true)}</td></tr>)}
      </tbody></table></div>}
  </section>;
}

type Report = 'trial' | 'profit' | 'position';

export function Reports({ ws }: { ws: Workspace }) {
  const [report, setReport] = useState<Report>('trial');
  const [snapshot, setSnapshot] = useState(ws);
  const [from, setFrom] = useState(ws.from);
  const [to, setTo] = useState(ws.asOf);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { setSnapshot(ws); }, [ws]);
  async function filter(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      setSnapshot(await api<Workspace>('/workspace?' + new URLSearchParams(report === 'profit' ? { asOf: to, from } : { asOf: to })));
    } catch (problem) {
      setError((problem as Error).message);
    } finally { setBusy(false); }
  }
  const currency = snapshot.business.currency;
  const incomes = snapshot.accounts.filter(account => account.category === 'income');
  const expenses = snapshot.accounts.filter(account => account.category === 'expense');
  const assets = snapshot.accounts.filter(account => account.category === 'asset');
  const liabilities = snapshot.accounts.filter(account => account.category === 'liability');
  const equity = snapshot.accounts.filter(account => account.category === 'equity');
  const positive = (account: Account) => BigInt(account.balance) > 0n ? BigInt(account.balance) : 0n;
  const negative = (account: Account) => BigInt(account.balance) < 0n ? abs(BigInt(account.balance)) : 0n;
  const period = (account: Account) => balanceFor(account, account.movement);
  const earnings = -(sum(incomes, account => account.balance) + sum(expenses, account => account.balance));
  const labelsByReport = { trial: 'Trial balance', profit: 'Profit and loss', position: 'Balance sheet' };
  const headers = report === 'trial' ? ['Account', 'Debit', 'Credit'] : ['Account', 'Amount'];
  const rows: { name: string; values: bigint[]; total?: boolean }[] = [];
  if (report === 'trial') {
    rows.push(...snapshot.accounts.map(account => ({ name: account.code + ' · ' + account.name, values: [positive(account), negative(account)] })));
    rows.push({ name: 'Total', values: [sum(snapshot.accounts, positive), sum(snapshot.accounts, negative)], total: true });
  } else if (report === 'profit') {
    rows.push(...[...incomes, ...expenses].map(account => ({ name: account.name, values: [period(account)] })));
    rows.push({ name: 'Net profit / loss', values: [sum(incomes, period) - sum(expenses, period)], total: true });
  } else {
    rows.push(...assets.map(account => ({ name: account.name, values: [balanceFor(account)] })));
    rows.push({ name: 'Total assets', values: [sum(assets, account => balanceFor(account))], total: true });
    rows.push(...[...liabilities, ...equity].map(account => ({ name: account.name, values: [balanceFor(account)] })));
    rows.push({ name: 'Cumulative net earnings', values: [earnings] });
    rows.push({ name: 'Total liabilities and equity', values: [sum([...liabilities, ...equity], account => balanceFor(account)) + earnings], total: true });
  }
  return <section className="panel">
    <div className="panel-heading"><div className="tabs" aria-label="Report">
      {(Object.keys(labelsByReport) as Report[]).map(option => <button key={option} className={report === option ? 'selected' : ''} onClick={() => setReport(option)}>{labelsByReport[option]}</button>)}</div>
      <button className="button secondary-button" onClick={() => csv('folio-' + report + '.csv', [[labelsByReport[report], snapshot.asOf],
        headers, ...rows.map(row => [row.name, ...row.values.map(value => decimal(value))])])}><Download size={16} />Export CSV</button></div>
    <form className="filter-toolbar report-filters" onSubmit={filter}>
      {report === 'profit' && <Field label="From"><input type="date" max={to} value={from} onChange={event => setFrom(event.target.value)} required /></Field>}
      <Field label={report === 'profit' ? 'To' : 'As of'}><input type="date" min={report === 'profit' ? from : undefined} value={to} onChange={event => setTo(event.target.value)} required /></Field>
      <button className="button primary-button" disabled={busy}>{busy ? 'Loading…' : 'Apply dates'}</button>
    </form>
    {error && <p className="form-error" role="alert">{error}</p>}
    <div className="report-subheading">{report === 'profit' ? dateLabel(snapshot.from) + ' – ' : 'As of '}{dateLabel(snapshot.asOf)} · {currency}</div>
    <div className="table-scroll"><table><thead><tr>{headers.map((title, index) => <th key={title} className={index ? 'align-right' : ''}>{title}</th>)}</tr></thead>
      <tbody>{rows.map((row, index) => <tr key={index} className={row.total ? 'total-row' : ''}><td>{row.name}</td>
        {row.values.map((value, column) => <td key={column} className="align-right amount nowrap">{money(value, currency, true)}</td>)}</tr>)}</tbody></table></div>
  </section>;
}

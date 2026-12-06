import { useEffect, useState, type FormEvent } from 'react';
import { ArrowRight, BarChart3, CalendarDays, ChevronRight, CircleCheck, KeyRound, Layers3, LayoutDashboard, LogOut, Menu, Plus, ReceiptText, Search, ShieldCheck, UsersRound, X } from 'lucide-react';
import { createRoot } from 'react-dom/client';
import '@fontsource-variable/dm-sans';
import './styles.css';
import { api, dateLabel, type Contact, type Entry, type User, type Workspace } from './model';
import { AccountForm, ContactForm, EntryDetail, ReversalForm, TransactionForm } from './forms';
import { Accounts, Contacts, Reports, Transactions } from './pages';
import { Brand, Field, initials, Modal } from './ui';
import { Dashboard } from './dashboard';
import { AdminPanel, PasswordForm } from './admin';

const pages = {
  overview: { label: 'Overview', title: 'Financial overview', detail: 'Your balances, cash flow, and latest activity at a glance.', icon: LayoutDashboard },
  transactions: { label: 'Transactions', title: 'Transactions', detail: 'Search, review, and export your posted transactions.', icon: ReceiptText },
  accounts: { label: 'Accounts', title: 'Accounts', detail: 'Manage your chart of accounts and review account activity.', icon: Layers3 },
  contacts: { label: 'Contacts', title: 'Contacts', detail: 'Track customer invoices and supplier bills.', icon: UsersRound },
  reports: { label: 'Reports', title: 'Reports', detail: 'Review your books by date and export financial statements.', icon: BarChart3 },
  admin: { label: 'Admin', title: 'Administration', detail: 'Manage company workspaces and sign-in access.', icon: ShieldCheck },
};
type Page = keyof typeof pages;
type Popup = { kind: 'transaction'; type?: 'receipt' | 'payment'; documentId?: number } | { kind: 'contact'; contactKind: Contact['kind'] }
  | { kind: 'account' | 'password' } | { kind: 'details' | 'reverse'; entry: Entry };

function currentPage(): Page {
  const page = window.location.hash.slice(1);
  return Object.hasOwn(pages, page) ? page as Page : 'overview';
}

function SignIn({ demo, onLogin }: { demo: boolean; onLogin: (user: User) => void }) {
  const [error, setError] = useState('');
  const [pending, setPending] = useState('');
  async function login(path: string, body?: string) {
    setError('');
    setPending(path);
    try {
      const result = await api<{ user: User }>(path, { method: 'POST', body });
      onLogin(result.user);
    } catch (problem) {
      setError((problem as Error).message);
    } finally { setPending(''); }
  }
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void login('/login', JSON.stringify(Object.fromEntries(new FormData(event.currentTarget).entries())));
  }
  return <main className="login-layout">
    <div className="login-brand"><Brand /></div>
    <section className="panel login-panel">
      <h1>Sign in to Folio</h1><p>Access your business ledger.</p>
      <form onSubmit={submit} className="login-form">
        <Field label="Email"><input name="email" type="email" autoComplete="username" placeholder="you@company.com" required /></Field>
        <Field label="Password"><input name="password" type="password" autoComplete="current-password" required /></Field>
        <button className="button primary-button" disabled={!!pending}>{pending === '/login' ? 'Signing in…' : 'Sign in'}</button>
      </form>
      {demo && <div className="demo-access"><button className="button secondary-button" disabled={!!pending} onClick={() => void login('/demo')}>
        {pending === '/demo' ? 'Opening demo…' : 'Open demo workspace'}</button><p>Explore the ledger with sample business data.</p></div>}
      {error && <p className="form-error" role="alert">{error}</p>}
    </section>
  </main>;
}

function App() {
  const [user, setUser] = useState<User | null | undefined>(undefined);
  const [demo, setDemo] = useState(false);
  const [ws, setWorkspace] = useState<Workspace | null>(null);
  const [selectedPage, setPage] = useState<Page>(currentPage);
  const page = selectedPage === 'admin' && !user?.isAdmin ? 'overview' : selectedPage;
  const [drawer, setDrawer] = useState(false);
  const [popup, setPopup] = useState<Popup | null>(null);
  const [toast, setToast] = useState('');
  const [error, setError] = useState('');
  const [search, setSearch] = useState(false);
  const [loadCount, setLoadCount] = useState(0);

  useEffect(() => {
    let active = true;
    api<{ user: User | null; demo: boolean }>('/session').then(result => {
      if (active) { setUser(result.user); setDemo(result.demo); setError(''); }
    }).catch(problem => { if (active) setError(problem.message); });
    return () => { active = false; };
  }, [loadCount]);
  useEffect(() => {
    if (!user || user.mustChangePassword) return;
    let active = true;
    api<Workspace>('/workspace').then(result => { if (active) { setWorkspace(result); setError(''); } })
      .catch(problem => { if (active) setError(problem.message); });
    return () => { active = false; };
  }, [user, loadCount]);
  useEffect(() => {
    const navigate = () => { setPage(currentPage()); setDrawer(false); };
    window.addEventListener('hashchange', navigate);
    return () => window.removeEventListener('hashchange', navigate);
  }, []);
  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(''), 4500);
    return () => clearTimeout(timer);
  }, [toast]);
  useEffect(() => {
    if (!drawer) return;
    const listener = (event: KeyboardEvent) => { if (event.key === 'Escape') setDrawer(false); };
    window.addEventListener('keydown', listener);
    return () => window.removeEventListener('keydown', listener);
  }, [drawer]);

  function close() { setPopup(null); }
  function openEntry(entry: Entry) { setPopup({ kind: 'details', entry }); }
  async function saved(message: string) {
    close();
    setToast(message);
    try { setWorkspace(await api<Workspace>('/workspace')); setError(''); }
    catch (problem) { setError((problem as Error).message); }
  }
  async function signOut() {
    try {
      await api('/logout', { method: 'POST' });
      setWorkspace(null);
      setUser(null);
      setPopup(null);
    } catch (problem) { setError((problem as Error).message); }
  }
  function retry() { setError(''); setLoadCount(count => count + 1); }

  if (user === null) return <SignIn demo={demo} onLogin={setUser} />;
  if (user?.mustChangePassword) return <main className="login-layout">
    <div className="login-brand"><Brand /></div>
    <section className="panel login-panel">
      <h1>Set your password</h1><p>Replace your temporary password to open your company ledger.</p>
      <PasswordForm firstSignIn onSaved={setUser} />
      {error && <p role="alert" className="form-error">{error}</p>}
      <button type="button" className="button secondary-button password-sign-out" onClick={() => void signOut()}>Sign out</button>
    </section>
  </main>;
  if (!ws || !user) return <main className="login-layout"><div className="login-brand"><Brand /></div>
    <div className="panel loader-card">{error ? <><p role="alert">{error}</p><button className="button primary-button" onClick={retry}>Retry</button></> : <p role="status">Loading workspace…</p>}</div>
  </main>;

  const name = ws.business.name;
  const current = pages[page];
  return <div className="app-shell">
    {drawer && <button className="nav-scrim" aria-label="Close navigation" onClick={() => setDrawer(false)} />}
    <aside className={'sidebar' + (drawer ? ' sidebar-open' : '')} aria-label="Workspace">
      <a href="#overview" className="brand-link" aria-label="Folio overview" onClick={() => setDrawer(false)}><Brand /></a>
      <div className="workspace-label"><span className="workspace-icon">{initials(name)}</span><div><strong>{name}</strong><small>{user.isDemo ? 'Demo workspace' : 'Business workspace'}</small></div></div>
      <span className="nav-heading">Workspace</span>
      <nav className="navigation" aria-label="Main navigation">{(Object.keys(pages) as Page[]).filter(key => key !== 'admin' || user.isAdmin).map(key => {
        const item = pages[key];
        return <a href={'#' + key} key={key} className={key === page ? 'active' : ''} aria-current={key === page ? 'page' : undefined}
          onClick={() => { setSearch(false); setDrawer(false); }}><item.icon size={19} strokeWidth={1.9} /><span>{item.label}</span>{key === page && <ChevronRight className="nav-marker" size={15} />}</a>;
      })}</nav>
      <div className="sidebar-bottom"><div className="profile">
        <span className="profile-initial">{user.isDemo ? 'DO' : initials(user.actor.split('@')[0])}</span>
        <div><strong>{user.isDemo ? 'Demo owner' : user.actor}</strong><small>{user.isAdmin ? 'Platform admin' : user.isDemo ? 'Owner' : 'Company user'}</small></div>
        {!user.isDemo && <button className="icon-button" onClick={() => setPopup({ kind: 'password' })} aria-label="Change password" title="Change password"><KeyRound size={16} /></button>}
        <button className="icon-button sign-out" onClick={() => void signOut()} aria-label="Sign out" title="Sign out"><LogOut size={18} /></button>
      </div></div>
    </aside>
    <div className="main-shell">
      <header className="topbar">
        <div className="breadcrumbs">
          <button className="icon-button menu-button" aria-label="Open navigation" aria-expanded={drawer} onClick={() => setDrawer(!drawer)}><Menu size={23} /></button>
          <span>{page === 'admin' ? 'Folio' : 'Workspace'}</span><ChevronRight size={15} /><strong>{current.label}</strong>
        </div>
        {page !== 'admin' && <div className="top-actions">
          <button className="icon-button top-search" title="Search transactions" aria-label="Search transactions" onClick={() => {
            setSearch(true);
            if (page === 'transactions') document.querySelector<HTMLInputElement>('.search-box input')?.focus();
            else window.location.hash = 'transactions';
          }}><Search size={19} /></button>
          <button className="button primary-button" onClick={() => setPopup({ kind: 'transaction' })}><Plus size={19} /><span>New transaction</span></button>
        </div>}
      </header>
      <main id="content" className="main-content">
        <div className={'page-heading' + (page === 'overview' ? ' overview-heading' : '')}>
          <div><h1>{current.title}</h1><p>{current.detail}</p></div>
          {page === 'overview' && <span className="date-chip"><CalendarDays size={16} />{dateLabel(ws.today, { month: 'long', day: 'numeric', year: 'numeric' })}</span>}
        </div>
        {error && <div className="banner" role="alert">{error}<button className="button secondary-button compact-button" onClick={retry}>Retry</button></div>}
        {page === 'overview' && <Dashboard ws={ws} onOpen={openEntry} />}
        {page === 'transactions' && <Transactions ws={ws} onOpen={openEntry} initialSearch={search} />}
        {page === 'accounts' && <Accounts ws={ws} onOpen={openEntry} onAdd={() => setPopup({ kind: 'account' })} />}
        {page === 'contacts' && <Contacts ws={ws} onOpen={openEntry} onAdd={contactKind => setPopup({ kind: 'contact', contactKind })}
          onPayment={(documentId, type) => setPopup({ kind: 'transaction', documentId, type })} />}
        {page === 'reports' && <Reports ws={ws} />}
        {page === 'admin' && <AdminPanel />}
      </main>
    </div>
    {popup?.kind === 'transaction' && <TransactionForm ws={ws} initialKind={popup.type} initialDocument={popup.documentId} onClose={close} onSaved={saved} />}
    {popup?.kind === 'account' && <AccountForm onClose={close} onSaved={saved} />}
    {popup?.kind === 'contact' && <ContactForm kind={popup.contactKind} onClose={close} onSaved={saved} />}
    {popup?.kind === 'details' && <EntryDetail entry={popup.entry} currency={ws.business.currency} onClose={close} onReverse={() => setPopup({ kind: 'reverse', entry: popup.entry })} />}
    {popup?.kind === 'reverse' && <ReversalForm entry={popup.entry} today={ws.today} onClose={close} onSaved={saved} />}
    {popup?.kind === 'password' && <Modal title="Change password" onClose={close}>
      <PasswordForm onSaved={updatedUser => { setUser(updatedUser); close(); setToast('Password updated.'); }} />
    </Modal>}
    {toast && <div className="toast" role="status"><CircleCheck size={19} />{toast}<button className="icon-button" aria-label="Dismiss message" onClick={() => setToast('')}><X size={16} /></button></div>}
  </div>;
}

createRoot(document.getElementById('root')!).render(<App />);

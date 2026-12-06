import { useEffect, useState, type FormEvent } from 'react';
import { Building2, Copy, KeyRound, Plus, Search, UserRoundPlus } from 'lucide-react';
import { api, companyCurrencies, type AdminCompany, type AdminUser, type User } from './model';
import { Empty, Field, initials, Modal } from './ui';

type Directory = { companies: AdminCompany[]; users: AdminUser[] };
type Action = { kind: 'company' } | { kind: 'user' } | { kind: 'reset'; user: AdminUser } | { kind: 'status'; user: AdminUser };
type Credential = { email: string; temporaryPassword: string };

export function PasswordForm({ firstSignIn, onSaved }: { firstSignIn?: boolean; onSaved: (user: User) => void }) {
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const { currentPassword, newPassword, confirmPassword } = Object.fromEntries(new FormData(event.currentTarget));
    if (newPassword !== confirmPassword) {
      setError('The new passwords do not match.');
      return;
    }
    setError('');
    setPending(true);
    try {
      const { user } = await api<{ user: User }>('/password', { method: 'POST', body: JSON.stringify({ currentPassword, newPassword }) });
      onSaved(user);
    } catch (problem) {
      setError((problem as Error).message);
    } finally {
      setPending(false);
    }
  }

  return <form className={firstSignIn ? 'login-form' : 'password-form'} onSubmit={submit}>
    <Field label={firstSignIn ? 'Temporary password' : 'Current password'}>
      <input type="password" name="currentPassword" autoComplete="current-password" required maxLength={256} />
    </Field>
    <Field label="New password">
      <input type="password" name="newPassword" autoComplete="new-password" required minLength={12} maxLength={256} />
    </Field>
    <Field label="Confirm new password">
      <input type="password" name="confirmPassword" autoComplete="new-password" required minLength={12} maxLength={256} />
    </Field>
    {error && <p className="form-error" role="alert">{error}</p>}
    <button className="button primary-button" disabled={pending}>{pending ? 'Saving…' : 'Save password'}</button>
  </form>;
}

export function AdminPanel() {
  const [directory, setDirectory] = useState<Directory>();
  const [filter, setFilter] = useState('');
  const [company, setCompany] = useState('');
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  const [action, setAction] = useState<Action | null>(null);
  const [credential, setCredential] = useState<Credential | null>(null);
  const [notice, setNotice] = useState('');
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    let active = true;
    api<Directory>('/admin').then(result => {
      if (active) { setDirectory(result); setError(''); }
    }).catch(problem => { if (active) setError(problem.message); });
    return () => { active = false; };
  }, [revision]);

  function saved(message: string, nextCredential?: Credential) {
    setAction(null);
    setNotice(message);
    setCopied(false);
    setCredential(nextCredential ?? null);
    setRevision(value => value + 1);
  }

  async function copyPassword() {
    if (!credential) return;
    try {
      await navigator.clipboard.writeText(credential.temporaryPassword);
      setCopied(true);
    } catch {
      setCopied(false);
      setNotice('Select and copy the temporary password from the field.');
    }
  }

  if (!directory) return <div className="panel admin-loading">
    {error ? <><p role="alert">{error}</p><button className="button secondary-button" onClick={() => setRevision(value => value + 1)}>Retry</button></>
      : <p role="status">Loading companies and users…</p>}
  </div>;

  const { companies, users } = directory;
  const companyById = new Map(companies.map(item => [item.id, item.name]));
  const countByCompany = new Map<number, number>();
  for (const user of users) countByCompany.set(user.companyId, (countByCompany.get(user.companyId) ?? 0) + 1);
  const shown = users.filter(user => (!company || user.companyId === Number(company)) &&
    user.email.toLowerCase().includes(filter.trim().toLowerCase()));

  return <div className="admin-layout">
    <section className="panel">
      <div className="panel-heading">
        <div><h2>Companies</h2><p>Each company has its own private ledger.</p></div>
        <button className="button secondary-button" onClick={() => setAction({ kind: 'company' })}><Plus size={17} />New company</button>
      </div>
      <div className="admin-companies">
        {companies.map(item => <button type="button" key={item.id} className="admin-company"
          aria-pressed={String(item.id) === company} onClick={() => setCompany(company === String(item.id) ? '' : String(item.id))}>
          <span className="admin-company-icon"><Building2 size={20} /></span>
          <span><strong>{item.name}</strong><small>{item.currency} · {countByCompany.get(item.id) ?? 0} {countByCompany.get(item.id) === 1 ? 'user' : 'users'}</small></span>
        </button>)}
      </div>
    </section>
    <section className="panel">
      <div className="panel-heading">
        <div><h2>Users</h2><p>Assign logins to companies and manage access.</p></div>
        <button className="button primary-button" disabled={!companies.length} onClick={() => setAction({ kind: 'user' })}><UserRoundPlus size={17} />Add user</button>
      </div>
      <div className="admin-filters">
        <label className="search-box"><Search size={17} /><input aria-label="Search user emails" placeholder="Search email" value={filter} onChange={event => setFilter(event.target.value)} /></label>
        <select aria-label="Filter by company" value={company} onChange={event => setCompany(event.target.value)}>
          <option value="">All companies</option>
          {companies.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select>
      </div>
      {notice && <p className="admin-notice" role="status">{notice}</p>}
      {error && <p className="admin-notice form-error" role="alert">{error}</p>}
      {!shown.length ? <Empty title="No users found">Add a user or change the filters.</Empty> :
        <div className="table-scroll"><table className="entry-table admin-users">
          <thead><tr><th scope="col">User</th><th scope="col">Company</th><th scope="col">Status</th><th scope="col">Actions</th></tr></thead>
          <tbody>{shown.map(user => <tr key={user.id}>
            <td><div className="admin-user"><span className="profile-initial">{initials(user.email.split('@')[0])}</span>
              <span><strong>{user.email}</strong><small>{user.isAdmin ? 'Platform admin' : 'Company user'}</small></span></div></td>
            <td>{companyById.get(user.companyId)}</td>
            <td><span className={'pill ' + (!user.active ? 'admin-disabled' : user.mustChangePassword ? 'admin-pending' : 'admin-active')}>
              {!user.active ? 'Disabled' : user.mustChangePassword ? 'Password setup' : 'Active'}</span></td>
            <td>{!user.isAdmin && <div className="admin-user-actions">
              {user.active && <button type="button" className="button secondary-button compact-button" aria-label={'Reset password for ' + user.email}
                onClick={() => setAction({ kind: 'reset', user })}><KeyRound size={14} />Reset password</button>}
              <button type="button" className="button secondary-button compact-button" aria-label={(user.active ? 'Disable ' : 'Enable ') + user.email}
                onClick={() => setAction({ kind: 'status', user })}>{user.active ? 'Disable' : 'Enable'}</button>
            </div>}</td>
          </tr>)}</tbody>
        </table></div>}
    </section>
    {action && <AdminAction action={action} companies={companies} selectedCompany={company} onClose={() => setAction(null)} onSaved={saved} />}
    {credential && <Modal title="Temporary password" subtitle={credential.email} onClose={() => setCredential(null)}>
      <div className="password-form">
        <p>Share this password with the user now. Folio will ask them to replace it at sign-in.</p>
        <Field label="Temporary password"><input readOnly value={credential.temporaryPassword} onFocus={event => event.currentTarget.select()} /></Field>
        <button type="button" className="button primary-button" onClick={() => void copyPassword()}><Copy size={17} />{copied ? 'Copied' : 'Copy password'}</button>
      </div>
    </Modal>}
  </div>;
}

function AdminAction({ action, companies, selectedCompany, onClose, onSaved }: {
  action: Action; companies: AdminCompany[]; selectedCompany: string; onClose: () => void; onSaved: (message: string, credential?: Credential) => void;
}) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const title = action.kind === 'company' ? 'Create company' : action.kind === 'user' ? 'Add user' :
    action.kind === 'reset' ? 'Reset password' : action.user.active ? 'Disable access' : 'Enable access';

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = Object.fromEntries(new FormData(event.currentTarget));
    setPending(true);
    setError('');
    try {
      if (action.kind === 'company') {
        await api('/admin/companies', { method: 'POST', body: JSON.stringify(data) });
        onSaved('Company workspace created.');
      } else if (action.kind === 'user') {
        const result = await api<{ temporaryPassword: string }>('/admin/users', { method: 'POST', body: JSON.stringify(data) });
        onSaved('User account created.', { ...result, email: String(data.email).trim().toLowerCase() });
      } else if (action.kind === 'reset') {
        const result = await api<{ temporaryPassword: string }>('/admin/users/' + action.user.id + '/reset-password', { method: 'POST' });
        onSaved('Password reset and existing sessions ended.', { ...result, email: action.user.email });
      } else {
        await api('/admin/users/' + action.user.id, { method: 'PATCH', body: JSON.stringify({ active: !action.user.active }) });
        onSaved(action.user.active ? 'User access disabled.' : 'User access enabled.');
      }
    } catch (problem) {
      setError((problem as Error).message);
    } finally {
      setPending(false);
    }
  }

  return <Modal title={title} subtitle={'user' in action ? action.user.email : undefined} onClose={() => { if (!pending) onClose(); }}>
    <form onSubmit={submit}>
      <div className="password-form">
        {action.kind === 'company' && <>
          <Field label="Company name"><input name="name" required maxLength={100} /></Field>
          <Field label="Ledger currency"><select name="currency">{companyCurrencies.map(currency => <option key={currency}>{currency}</option>)}</select></Field>
        </>}
        {action.kind === 'user' && <>
          <Field label="Email address"><input type="email" name="email" required maxLength={254} autoComplete="off" /></Field>
          <Field label="Company"><select name="companyId" required defaultValue={selectedCompany}>
            <option value="" disabled>Select a company</option>
            {companies.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select></Field>
        </>}
        {action.kind === 'reset' && <p>This ends their current sessions and generates a temporary password.</p>}
        {action.kind === 'status' && <p>{action.user.active
          ? 'This signs the user out and blocks future sign-ins.' : 'This restores sign-in with the user’s current password.'}</p>}
        {error && <p className="form-error" role="alert">{error}</p>}
      </div>
      <div className="modal-actions">
        <button type="button" className="button secondary-button" disabled={pending} onClick={onClose}>Cancel</button>
        <button className="button primary-button" disabled={pending}>{pending ? 'Saving…' : title}</button>
      </div>
    </form>
  </Modal>;
}

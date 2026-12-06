import { randomBytes } from 'node:crypto';
import { Router } from 'express';
import { companyCurrencies, type AdminCompany, type AdminUser, type User } from '../shared/ledger';
import { hashPassword } from './auth';
import { LedgerError, pool, transaction } from './db';
import { getId, getText } from './ledger';

export const admin = Router();

admin.use((_req, res, next) => {
  if (!(res.locals.user as User).isAdmin) throw new LedgerError('Administrator access is required.', 403);
  next();
});

admin.get('/', async (_req, res) => {
  const [{ rows: companies }, { rows: users }] = await Promise.all([
    pool.query<AdminCompany>('SELECT id, name, currency FROM companies WHERE NOT is_demo ORDER BY lower(name), id'),
    pool.query<AdminUser>(`SELECT o.id, o.email, o.company_id AS "companyId", o.active, o.is_platform_admin AS "isAdmin",
      o.must_change_password AS "mustChangePassword" FROM folio_users o JOIN companies c ON c.id = o.company_id
      WHERE NOT c.is_demo ORDER BY o.email`),
  ]);
  res.json({ companies, users });
});

admin.post('/companies', async (req, res) => {
  const name = getText(req.body?.name, 'Company name', 100);
  const currency = getText(req.body?.currency, 'Currency', 3) as AdminCompany['currency'];
  if (!companyCurrencies.includes(currency)) throw new LedgerError('Select a supported currency.');
  const company = await transaction(async db => {
    const { rows: [created] } = await db.query<AdminCompany>(
      'INSERT INTO companies (name, currency) VALUES ($1, $2) RETURNING id, name, currency', [name, currency]);
    await db.query('SELECT initialize_company_accounts($1)', [created.id]);
    return created;
  });
  res.status(201).json(company);
});

admin.post('/users', async (req, res) => {
  const email = getText(req.body?.email, 'Email', 254).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new LedgerError('Enter a valid email address.');
  const companyId = getId(req.body?.companyId, 'Company');
  const temporaryPassword = randomBytes(24).toString('base64url');
  const { rowCount } = await pool.query(`INSERT INTO folio_users (email, password_hash, company_id, must_change_password)
    SELECT $1, $2, id, true FROM companies WHERE id = $3 AND NOT is_demo`,
  [email, await hashPassword(temporaryPassword), companyId]);
  if (!rowCount) throw new LedgerError('Company workspace is unavailable.', 404);
  res.status(201).json({ temporaryPassword });
});

admin.patch('/users/:id', async (req, res) => {
  const active = req.body?.active;
  if (typeof active !== 'boolean') throw new LedgerError('Select an account status.');
  await transaction(async db => {
    const { rows: [owner] } = await db.query(`UPDATE folio_users SET active = $2
      WHERE id::text = $1 AND NOT is_platform_admin RETURNING id`, [req.params.id, active]);
    if (!owner) throw new LedgerError('User account is unavailable.', 404);
    if (!active) await db.query('DELETE FROM folio_sessions WHERE owner_id = $1', [owner.id]);
  });
  res.sendStatus(204);
});

admin.post('/users/:id/reset-password', async (req, res) => {
  const temporaryPassword = randomBytes(24).toString('base64url');
  const passwordHash = await hashPassword(temporaryPassword);
  await transaction(async db => {
    const { rows: [owner] } = await db.query(`UPDATE folio_users SET password_hash = $2, must_change_password = true
      WHERE id::text = $1 AND NOT is_platform_admin AND active RETURNING id`, [req.params.id, passwordHash]);
    if (!owner) throw new LedgerError('Active user account is unavailable.', 404);
    await db.query('DELETE FROM folio_sessions WHERE owner_id = $1', [owner.id]);
  });
  res.json({ temporaryPassword });
});

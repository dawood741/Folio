import { comparePassword, hashPassword, newPassword } from './auth';
import { pool, transaction } from './db';
import { postEntry } from './ledger';

const demo = process.env.DEMO_MODE === 'true';
const name = process.env.BUSINESS_NAME?.trim() || 'My Business';
const currency = process.env.BUSINESS_CURRENCY || 'PKR';
const email = process.env.OWNER_EMAIL?.trim().toLowerCase();
const password = process.env.OWNER_PASSWORD;

try {
  if (!process.env.DATABASE_URL) throw new Error('Set DATABASE_URL before seeding.');
  if (email) newPassword(password);
  if (!demo && !email) throw new Error('Set OWNER_EMAIL and OWNER_PASSWORD for your owner login.');

  const companyId: number = await transaction(async db => {
    const { rows: [company] } = demo
      ? await db.query(`INSERT INTO companies (name, currency, is_demo) VALUES ($1, $2, true)
          ON CONFLICT (is_demo) WHERE is_demo DO UPDATE SET name = companies.name
          RETURNING id`, [name, currency])
      : await db.query(`UPDATE companies SET name = $1, currency = $2
          WHERE id = 1 AND NOT EXISTS (SELECT 1 FROM business)
          AND NOT EXISTS (SELECT 1 FROM folio_users WHERE company_id = 1)
          AND NOT EXISTS (SELECT 1 FROM journal_entries WHERE company_id = 1) RETURNING id`, [name, currency]);
    const companyId = company?.id ?? 1;
    await db.query('SELECT initialize_company_accounts($1)', [companyId]);
    if (email && password) {
      const previous = (await db.query('SELECT id, password_hash, company_id FROM folio_users WHERE email = $1 FOR UPDATE', [email])).rows[0];
      if (!previous) {
        await db.query('INSERT INTO folio_users (email, password_hash, company_id) VALUES ($1, $2, 1)', [email, await hashPassword(password)]);
      } else if (previous.company_id !== 1) {
        throw new Error('The owner email already belongs to a different workspace.');
      } else if (!(await comparePassword(password, previous.password_hash))) {
        await db.query('UPDATE folio_users SET password_hash = $1, must_change_password = false WHERE id = $2', [await hashPassword(password), previous.id]);
        await db.query('DELETE FROM folio_sessions WHERE owner_id = $1', [previous.id]);
      }
    }
    return companyId;
  });

  if (demo) {
    const ids: Record<string, number> = {};
    for (const [contact, kind, address] of [
      ['Atlas Creative', 'customer', 'accounts@atlas.example'],
      ['Bloom & Co.', 'customer', 'hello@bloom.example'],
      ['Summit Retail', 'customer', 'billing@summit.example'],
      ['Studio Supply', 'supplier', 'accounts@studiosupply.example'],
      ['Paper Plane', 'supplier', 'billing@paperplane.example'],
    ]) {
      ids[contact] = (await pool.query(`INSERT INTO contacts (name, kind, email, company_id) VALUES ($1, $2, $3, $4)
        ON CONFLICT (company_id, name, kind) DO UPDATE SET name = EXCLUDED.name RETURNING id`, [contact, kind, address, companyId])).rows[0].id;
    }
    const accountIds = Object.fromEntries((await pool.query('SELECT role, id FROM accounts WHERE role IS NOT NULL AND company_id = $1', [companyId])).rows.map(row => [row.role, row.id]));
    const today = new Date((await pool.query('SELECT created_at::date::text AS day FROM companies WHERE id = $1', [companyId])).rows[0].day + 'T12:00:00Z');
    function date(offset: number, day: number) {
      return new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() + offset, day)).toISOString().slice(0, 10);
    }
    const recentDay = Math.min(today.getUTCDate(), 24);
    let fixture = 0;
    const post = (kind: string, description: string, amount: string, when: string, details = {}) =>
      postEntry(companyId, { kind, description, amount, date: when, ...details }, 'Demo setup',
        '3bcc1037-5996-4064-96a6-' + String(++fixture).padStart(12, '0'));
    await post('opening', 'Opening bank balance', '125000', date(-5, 1), { accountId: accountIds.bank });
    const incomes = ['146000', '192500', '175000', '236000', '205000'];
    const expenses = ['61500', '86000', '82000', '112500', '94000'];
    for (let month = 0; month < 5; month++) {
      await post('cash_sale', 'Sales settlement', incomes[month], date(month - 5, 8), { accountId: accountIds.bank });
      await post('expense', 'Operating expenses', expenses[month], date(month - 5, 15), { accountId: accountIds.bank });
    }
    const lastMonthInvoice = await post('credit_sale', 'Brand identity project', '92000', date(-1, 24), {
      contactId: ids['Atlas Creative'], dueDate: date(0, 18), reference: 'INV-1041',
    });
    await post('credit_sale', 'Website design retainer', '76000', date(0, Math.max(1, recentDay - 1)), {
      contactId: ids['Bloom & Co.'], dueDate: date(0, 25), reference: 'INV-1042',
    });
    await post('expense', 'Software subscriptions', '24500', date(0, Math.max(1, recentDay - 1)), {
      accountId: accountIds.bank, reference: 'EXP-0183',
    });
    await post('bill', 'Production materials', '58500', date(0, recentDay), {
      contactId: ids['Studio Supply'], dueDate: date(0, 20), reference: 'BILL-0092',
    });
    await post('cash_sale', 'Retail design package', '155000', date(0, recentDay), {
      accountId: accountIds.bank, reference: 'POS-0064',
    });
    await post('transfer', 'Cash float for operations', '40000', date(0, recentDay), {
      accountId: accountIds.bank, toAccountId: accountIds.cash, reference: 'TRF-0038',
    });
    await post('receipt', 'Atlas Creative payment', '48000', date(0, recentDay), {
      documentId: lastMonthInvoice, accountId: accountIds.bank, reference: 'RCPT-0087',
    });
    console.log('Demo workspace is ready.');
  } else {
    console.log('Business and owner are ready.');
  }
} finally {
  await pool.end();
}

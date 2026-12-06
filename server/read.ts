import type { Account, Contact, Document, Entry, Workspace } from '../shared/ledger';
import { LedgerError, transaction } from './db';
import { getDate } from './ledger';

export async function readWorkspace(companyId: number, asOf?: unknown, from?: unknown): Promise<Workspace> {
  const end = asOf == null ? null : getDate(asOf, 'Report end date');
  const start = from == null ? null : getDate(from, 'Report start date');
  return transaction(async db => {
    const { rows: [dates] } = await db.query<Pick<Workspace, 'asOf' | 'from' | 'today'>>(`SELECT
      COALESCE($1::date, current_date)::text AS "asOf",
      COALESCE($2::date, date_trunc('month', COALESCE($1::date, current_date))::date)::text AS "from",
      current_date::text AS today`, [end, start]);
    const business = (await db.query<Workspace['business']>('SELECT name, currency FROM companies WHERE id = $1', [companyId])).rows[0];
    if (!business) throw new LedgerError('Company workspace is unavailable.', 404);
    const { rows: accounts } = await db.query<Account>(`SELECT a.id, a.code, a.name, a.category, a.role, a.liquid,
        COALESCE(sum(l.amount) FILTER (WHERE j.entry_date <= $1), 0)::text AS balance,
        COALESCE(sum(l.amount) FILTER (WHERE j.entry_date BETWEEN $2 AND $1), 0)::text AS movement
      FROM accounts a LEFT JOIN journal_lines l ON l.account_id = a.id
      LEFT JOIN journal_entries j ON j.id = l.entry_id
      WHERE a.company_id = $3 GROUP BY a.id ORDER BY a.code`, [dates.asOf, dates.from, companyId]);
    const { rows: contacts } = await db.query<Contact>('SELECT id, name, kind, email FROM contacts WHERE company_id = $1 ORDER BY name', [companyId]);
    const { rows: documents } = await db.query<Document>(`SELECT d.entry_id AS id, d.contact_id AS "contactId", c.name AS contact,
        c.kind, j.description, j.reference, j.entry_date::text AS date, d.due_date::text AS "dueDate",
        d.total::text, (d.total - COALESCE(paid.amount, 0))::text AS outstanding
      FROM documents d JOIN journal_entries j ON j.id = d.entry_id JOIN contacts c ON c.id = d.contact_id
      LEFT JOIN LATERAL (
        SELECT sum(a.amount) AS amount FROM allocations a JOIN journal_entries p ON p.id = a.payment_id
        WHERE a.document_id = d.entry_id AND p.entry_date <= $1
          AND NOT EXISTS (SELECT 1 FROM journal_entries r WHERE r.reversal_of = p.id AND r.entry_date <= $1)
      ) paid ON true
      WHERE d.company_id = $2 AND j.entry_date <= $1 AND NOT EXISTS (
        SELECT 1 FROM journal_entries r WHERE r.reversal_of = j.id AND r.entry_date <= $1)
      ORDER BY d.due_date, j.id`, [dates.asOf, companyId]);
    const { rows: entries } = await db.query<Entry>(`SELECT j.id, j.entry_date::text AS date, j.kind, j.description, j.reference,
        j.contact_id AS "contactId", c.name AS contact, j.reversal_of AS "reversalOf", j.actor,
        reversals.id AS "reversedBy", reversals.entry_date::text AS "reversedOn",
        sum(l.amount) FILTER (WHERE l.amount > 0)::text AS amount,
        json_agg(json_build_object('accountId', a.id, 'account', a.name, 'amount', l.amount::text) ORDER BY l.position) AS lines
      FROM journal_entries j JOIN journal_lines l ON l.entry_id = j.id JOIN accounts a ON a.id = l.account_id
      LEFT JOIN contacts c ON c.id = j.contact_id
      LEFT JOIN journal_entries reversals ON reversals.reversal_of = j.id AND reversals.entry_date <= $1
      WHERE j.company_id = $2 AND j.entry_date <= $1
      GROUP BY j.id, c.name, reversals.id ORDER BY j.entry_date DESC, j.id DESC`, [dates.asOf, companyId]);
    const { rows: trend } = await db.query<Workspace['trend'][number]>(`WITH months AS (
        SELECT generate_series(date_trunc('month', $1::date) - interval '5 months',
          date_trunc('month', $1::date), interval '1 month') AS month
      ), cash AS (
        SELECT date_trunc('month', j.entry_date) AS month, l.amount,
          CASE WHEN j.kind = 'reversal' THEN -l.amount ELSE l.amount END AS original_sign
        FROM journal_lines l JOIN accounts a ON a.id = l.account_id JOIN journal_entries j ON j.id = l.entry_id
        LEFT JOIN journal_entries original ON original.id = j.reversal_of
        WHERE j.company_id = $2 AND a.liquid AND j.entry_date BETWEEN (SELECT min(month) FROM months) AND $1::date
          AND COALESCE(original.kind, j.kind) NOT IN ('transfer', 'opening')
      )
      SELECT to_char(months.month, 'YYYY-MM-DD') AS month,
        COALESCE(sum(cash.amount) FILTER (WHERE cash.original_sign > 0), 0)::text AS inflow,
        COALESCE(-sum(cash.amount) FILTER (WHERE cash.original_sign < 0), 0)::text AS outflow
      FROM months LEFT JOIN cash ON cash.month = months.month GROUP BY months.month ORDER BY months.month`, [dates.asOf, companyId]);
    return { business, ...dates, accounts, contacts, documents, entries, trend };
  }, true);
}

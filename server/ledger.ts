import { LedgerError, transaction } from './db';
import type { PoolClient } from 'pg';

export const kinds = ['cash_sale', 'credit_sale', 'expense', 'bill', 'receipt', 'payment', 'transfer', 'opening'] as const;
type Kind = typeof kinds[number];
type Account = { id: number; role: string | null; category: string; liquid: boolean };
type Line = { account: number; amount: bigint };

export function getText(value: unknown, label: string, length: number, required = true): string {
  if (value == null && !required) return '';
  if (typeof value !== 'string' || value.length > length || (required && !value.trim())) {
    throw new LedgerError(label + ' is invalid.');
  }
  return value.trim();
}

export function getDate(value: unknown, label = 'Date'): string {
  const date = getText(value, label, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date.startsWith('0000')) throw new LedgerError(label + ' is invalid.');
  const parsed = new Date(date + 'T00:00:00.000Z');
  if (Number.isNaN(parsed.valueOf()) || parsed.toISOString().slice(0, 10) !== date) throw new LedgerError(label + ' is invalid.');
  return date;
}

export function getId(value: unknown, label = 'Record'): number {
  const id = typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value;
  if (typeof id !== 'number' || !Number.isInteger(id) || id < 1 || id > 2147483647) throw new LedgerError('Select a valid ' + label.toLowerCase() + '.');
  return id;
}

function parseAmount(value: unknown): bigint {
  const amount = getText(value, 'Amount', 15);
  if (!/^\d{1,12}(\.\d{1,2})?$/.test(amount)) throw new LedgerError('Enter an amount with up to two decimal places.');
  const [whole, decimals = ''] = amount.split('.');
  const minor = BigInt(whole) * 100n + BigInt(decimals.padEnd(2, '0'));
  if (minor <= 0n) throw new LedgerError('Amount must be greater than zero.');
  return minor;
}

function getKey(value: unknown): string | null {
  if (value == null) return null;
  const key = getText(value, 'Request key', 36);
  if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(key)) throw new LedgerError('Request key is invalid.');
  return key.toLowerCase();
}

async function checkRequest(db: PoolClient, companyId: number, key: string | null, body: string, actor: string) {
  if (!key) return null;
  await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1, $2))', [key, companyId]);
  const prior = (await db.query('SELECT id, request_body, actor FROM journal_entries WHERE request_key = $1 AND company_id = $2', [key, companyId])).rows[0];
  if (!prior) return null;
  if (prior.request_body !== body || prior.actor !== actor) throw new LedgerError('This request key has already been used.', 409);
  return prior.id as number;
}

async function insertEntry(db: PoolClient, companyId: number, entry: {
  date: string; kind: Kind | 'reversal'; description: string; reference?: string; contact?: number | null;
  reversalOf?: number; actor: string; key: string | null; source: string; lines: Line[];
}) {
  const entryId: number = (await db.query(
    `INSERT INTO journal_entries (entry_date, kind, description, reference, contact_id, reversal_of, actor, request_key, request_body, company_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING id`,
    [entry.date, entry.kind, entry.description, entry.reference || null, entry.contact, entry.reversalOf,
     entry.actor, entry.key, entry.key ? entry.source : null, companyId],
  )).rows[0].id;
  await db.query(`INSERT INTO journal_lines (entry_id, position, account_id, amount, company_id)
    SELECT $1, ord, account, amount, $4
    FROM unnest($2::integer[], $3::bigint[]) WITH ORDINALITY AS lines(account, amount, ord)`,
    [entryId, entry.lines.map(line => line.account), entry.lines.map(line => line.amount.toString()), companyId]);
  await db.query('INSERT INTO audit_events (event_type, entry_id, actor, company_id) VALUES ($1, $2, $3, $4)',
    [entry.reversalOf ? 'entry.reversed' : 'entry.posted', entryId, entry.actor, companyId]);
  return entryId;
}

export async function postEntry(companyId: number, payload: Record<string, unknown>, actor: string, requestKey?: unknown) {
  const key = getKey(requestKey);
  const kind = payload.kind as Kind;
  if (!kinds.includes(kind)) throw new LedgerError('Select a transaction type.');
  const date = getDate(payload.date);
  const description = getText(payload.description, 'Description', 160);
  const reference = getText(payload.reference, 'Reference', 64, false);
  const amount = parseAmount(payload.amount);
  const source = JSON.stringify(payload);

  return transaction(async db => {
    const duplicate = await checkRequest(db, companyId, key, source, actor);
    if (duplicate != null) return duplicate;
    const accounts = (await db.query<Account>('SELECT id, role, category, liquid FROM accounts WHERE company_id = $1', [companyId])).rows;
    const role = (name: string) => accounts.find(account => account.role === name)!.id;
    const selected = (value: unknown, label: string, accepts: (account: Account) => boolean) => {
      const id = getId(value, label);
      if (!accounts.some(account => account.id === id && accepts(account))) throw new LedgerError('Select a valid ' + label + '.');
      return id;
    };
    const liquid = (value: unknown, label: string) => selected(value, label, account => account.liquid);
    const expense = () => payload.categoryId
      ? selected(payload.categoryId, 'expense account', account => account.category === 'expense')
      : role('expense');

    let debit: number;
    let credit: number;
    let contact: number | null = null;
    let dueDate: string | null = null;
    let documentId: number | null = null;
    let openingDocument = false;

    switch (kind) {
      case 'cash_sale':
        debit = liquid(payload.accountId, 'deposit account');
        credit = role('sales');
        break;
      case 'credit_sale':
      case 'bill':
        contact = getId(payload.contactId, kind === 'bill' ? 'supplier' : 'customer');
        dueDate = getDate(payload.dueDate, 'Due date');
        if (dueDate < date) throw new LedgerError('Due date must be on or after the transaction date.');
        debit = kind === 'bill' ? expense() : role('receivable');
        credit = kind === 'bill' ? role('payable') : role('sales');
        break;
      case 'expense':
        debit = expense();
        credit = liquid(payload.accountId, 'payment account');
        break;
      case 'receipt':
      case 'payment': {
        documentId = getId(payload.documentId, 'invoice or bill');
        const document = (await db.query(
          `SELECT d.contact_id, d.total, j.kind, j.entry_date::text AS date, c.kind AS contact_kind
           FROM documents d JOIN journal_entries j ON j.id = d.entry_id JOIN contacts c ON c.id = d.contact_id
           WHERE d.entry_id = $1 AND d.company_id = $2 FOR UPDATE OF d, j`, [documentId, companyId])).rows[0];
        if (!document || document.contact_kind !== (kind === 'receipt' ? 'customer' : 'supplier')) {
          throw new LedgerError('Select an open invoice or bill.');
        }
        if (date < document.date) throw new LedgerError('Payment date must be on or after the invoice or bill date.');
        const balances = (await db.query(
          `SELECT EXISTS (SELECT 1 FROM journal_entries WHERE reversal_of = $1) AS reversed,
              COALESCE((SELECT sum(a.amount) FROM allocations a WHERE document_id = $1
                AND NOT EXISTS (SELECT 1 FROM journal_entries r WHERE r.reversal_of = a.payment_id)), 0)::text AS paid,
              (SELECT max(r.entry_date)::text FROM allocations a JOIN journal_entries r ON r.reversal_of = a.payment_id
                WHERE document_id = $1) AS last_reversal
          `, [documentId])).rows[0];
        if (balances.reversed) throw new LedgerError('That document has been reversed.', 409);
        if (balances.last_reversal && date < balances.last_reversal) throw new LedgerError('Payment date must be on or after the latest payment reversal.');
        if (amount > BigInt(document.total) - BigInt(balances.paid)) throw new LedgerError('Amount exceeds the outstanding balance.', 409);
        contact = document.contact_id;
        debit = kind === 'receipt' ? liquid(payload.accountId, 'deposit account') : role('payable');
        credit = kind === 'receipt' ? role('receivable') : liquid(payload.accountId, 'payment account');
        break;
      }
      case 'transfer':
        credit = liquid(payload.accountId, 'source account');
        debit = liquid(payload.toAccountId, 'destination account');
        if (debit === credit) throw new LedgerError('Choose two different accounts.');
        break;
      case 'opening': {
        const account = selected(payload.accountId, 'account', candidate => candidate.role !== 'capital'
          && ['asset', 'liability', 'equity'].includes(candidate.category));
        const target = accounts.find(item => item.id === account)!;
        const creditBalance = target.category !== 'asset';
        if (target.role === 'receivable' || target.role === 'payable') {
          contact = getId(payload.contactId, target.role === 'receivable' ? 'customer' : 'supplier');
          dueDate = getDate(payload.dueDate, 'Due date');
          openingDocument = true;
        }
        debit = creditBalance ? role('capital') : account;
        credit = creditBalance ? account : role('capital');
        break;
      }
    }
    if (contact && dueDate) {
      const record = (await db.query('SELECT kind FROM contacts WHERE id = $1 AND company_id = $2', [contact, companyId])).rows[0];
      const expected = credit === role('payable') ? 'supplier' : 'customer';
      if (record?.kind !== expected) throw new LedgerError('Select a valid ' + expected + '.');
    }

    const id = await insertEntry(db, companyId, { date, kind, description, reference, contact, actor, key, source,
      lines: [{ account: debit, amount }, { account: credit, amount: -amount }] });
    if (dueDate && (openingDocument || kind === 'credit_sale' || kind === 'bill')) {
      await db.query('INSERT INTO documents (entry_id, contact_id, due_date, total, company_id) VALUES ($1, $2, $3, $4, $5)',
        [id, contact, dueDate, amount.toString(), companyId]);
    }
    if (documentId) await db.query('INSERT INTO allocations (payment_id, document_id, amount, company_id) VALUES ($1, $2, $3, $4)',
      [id, documentId, amount.toString(), companyId]);
    return id;
  });
}

export async function reverseEntry(companyId: number, entryId: number, payload: Record<string, unknown>, actor: string, requestKey?: unknown) {
  const key = getKey(requestKey);
  const date = getDate(payload.date);
  const reason = getText(payload.reason, 'Reason', 160);
  const source = JSON.stringify({ entryId, date, reason });
  return transaction(async db => {
    const duplicate = await checkRequest(db, companyId, key, source, actor);
    if (duplicate != null) return duplicate;
    const original = (await db.query(`SELECT id, entry_date::text AS date, kind, contact_id,
      reference FROM journal_entries WHERE id = $1 AND company_id = $2 FOR UPDATE`, [entryId, companyId])).rows[0];
    if (!original) throw new LedgerError('Transaction not found.', 404);
    if (original.kind === 'reversal') throw new LedgerError('A reversal cannot be reversed.');
    if (date < original.date) throw new LedgerError('Reversal must be dated on or after the original transaction.');
    const existing = await db.query('SELECT 1 FROM journal_entries WHERE reversal_of = $1', [entryId]);
    if (existing.rowCount) throw new LedgerError('This transaction has already been reversed.', 409);

    const affected = (await db.query('SELECT document_id FROM allocations WHERE payment_id = $1', [entryId])).rows[0];
    if (affected) {
      await db.query('SELECT entry_id FROM documents WHERE entry_id = $1 FOR UPDATE', [affected.document_id]);
    }
    const payments = (await db.query(`SELECT count(*) FILTER (WHERE r.id IS NULL)::int AS active,
      max(r.entry_date)::text AS last_reversal FROM allocations a
      LEFT JOIN journal_entries r ON r.reversal_of = a.payment_id WHERE a.document_id = $1`, [entryId])).rows[0];
    if (payments.active) throw new LedgerError('Reverse linked payments before reversing this invoice or bill.', 409);
    if (payments.last_reversal && date < payments.last_reversal) throw new LedgerError('Reversal date must be on or after all linked payment reversals.');
    const { rows } = await db.query('SELECT account_id AS account, -amount AS amount FROM journal_lines WHERE entry_id = $1 ORDER BY position', [entryId]);
    return insertEntry(db, companyId, { date, kind: 'reversal', description: reason, reference: original.reference,
      contact: original.contact_id, reversalOf: entryId, actor, key, source,
      lines: rows.map(line => ({ account: line.account, amount: BigInt(line.amount) })) });
  });
}

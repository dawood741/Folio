import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, test } from 'node:test';

const testUrl = process.env.TEST_DATABASE_URL;
if (!testUrl || !new URL(testUrl).pathname.endsWith('_test') || testUrl === process.env.DATABASE_URL) {
  throw new Error('Set TEST_DATABASE_URL to a separate migrated database whose name ends in _test.');
}
process.env.DATABASE_URL = testUrl;
const { pool, transaction } = await import('../server/db');
const { postEntry, reverseEntry } = await import('../server/ledger');
const { readWorkspace } = await import('../server/read');

after(() => pool.end());

test('posts and reverses a partial receipt, protecting allocations and preserving historical reports', async () => {
  const actor = 'Integration test';
  const unique = randomUUID();
  const dates = (await pool.query(`SELECT current_date::text AS today,
    (current_date - 1)::text AS yesterday, (current_date + 30)::text AS due`)).rows[0];
  const customer: number = (await pool.query("INSERT INTO contacts (name, kind) VALUES ($1, 'customer') RETURNING id",
    ['Test customer ' + unique])).rows[0].id;
  const initial = await readWorkspace();
  const bank = initial.accounts.find(account => account.role === 'bank')!;
  const expectedBank = BigInt(bank.balance);
  const expectedRevenue = BigInt(initial.accounts.find(account => account.role === 'sales')!.balance);
  const sale = { kind: 'credit_sale', date: dates.yesterday, dueDate: dates.due, description: 'Test credit sale',
    amount: '10000', contactId: customer, reference: unique };
  const saleKey = randomUUID();
  const invoice = await postEntry(sale, actor, saleKey);
  assert.equal(await postEntry(sale, actor, saleKey), invoice);
  await assert.rejects(() => postEntry({ ...sale, amount: '9000' }, actor, saleKey), /already been used/);
  const receipt = { kind: 'receipt', date: dates.today, description: 'Test partial receipt',
    amount: '4000', documentId: invoice, accountId: bank.id };
  const paymentId = await postEntry(receipt, actor, randomUUID());
  const got = await readWorkspace();
  assert.equal(got.documents.find(doc => doc.id === invoice)?.outstanding, '600000');
  assert.equal(BigInt(got.accounts.find(account => account.id === bank.id)!.balance), expectedBank + 400000n);
  assert.equal(BigInt(got.accounts.find(account => account.role === 'sales')!.balance), expectedRevenue - 1000000n);
  const historical = await readWorkspace(dates.yesterday);
  assert.equal(historical.documents.find(doc => doc.id === invoice)?.outstanding, '1000000');

  const races = await Promise.allSettled([
    postEntry({ ...receipt, amount: '6000' }, actor, randomUUID()),
    postEntry({ ...receipt, amount: '6000' }, actor, randomUUID()),
  ]);
  assert.deepEqual(races.map(result => result.status).sort(), ['fulfilled', 'rejected']);
  const winner = races.find(result => result.status === 'fulfilled')!;
  await assert.rejects(() => reverseEntry(invoice, { date: dates.today, reason: 'Test order' }, actor), /Reverse linked payments/);
  await reverseEntry(winner.value, { date: dates.today, reason: 'Undo concurrent test receipt' }, actor);
  const reversal = await reverseEntry(paymentId, { date: dates.today, reason: 'Undo partial receipt' }, actor, randomUUID());
  const restored = await readWorkspace();
  assert.equal(restored.documents.find(doc => doc.id === invoice)?.outstanding, '1000000');
  assert.equal(restored.entries.find(entry => entry.id === reversal)?.reversalOf, paymentId);
  assert.equal(restored.entries.find(entry => entry.id === paymentId)?.reversedBy, reversal);
  assert.equal(BigInt(restored.accounts.find(account => account.id === bank.id)!.balance), expectedBank);
  assert.equal(restored.accounts.reduce((total, account) => total + BigInt(account.balance), 0n), 0n);
});

test('records a supplier payment and transfer, and rejects an unbalanced journal', async () => {
  const actor = 'Integration test';
  const date = (await pool.query('SELECT current_date::text AS date')).rows[0].date;
  const supplier = (await pool.query("INSERT INTO contacts (name, kind) VALUES ($1, 'supplier') RETURNING id",
    ['Test supplier ' + randomUUID()])).rows[0].id;
  const snapshot = await readWorkspace();
  const bank = snapshot.accounts.find(account => account.role === 'bank')!;
  const cash = snapshot.accounts.find(account => account.role === 'cash')!;
  const billId = await postEntry({ kind: 'bill', date, dueDate: date, description: 'Test supplier bill', amount: '1000', contactId: supplier }, actor);
  await postEntry({ kind: 'payment', date, description: 'Test supplier payment', amount: '500', documentId: billId, accountId: bank.id }, actor);
  await postEntry({ kind: 'transfer', date, description: 'Test cash transfer', amount: '100', accountId: bank.id, toAccountId: cash.id }, actor);
  const result = await readWorkspace();
  assert.equal(result.documents.find(doc => doc.id === billId)?.outstanding, '50000');
  assert.equal(BigInt(result.accounts.find(account => account.id === bank.id)!.balance), BigInt(bank.balance) - 60000n);
  assert.equal(BigInt(result.accounts.find(account => account.id === cash.id)!.balance), BigInt(cash.balance) + 10000n);
  await assert.rejects(transaction(async db => {
    const entry = (await db.query(`INSERT INTO journal_entries (entry_date, kind, description, actor)
      VALUES (current_date, 'transfer', 'Unbalanced test', $1) RETURNING id`, [actor])).rows[0].id;
    await db.query('INSERT INTO journal_lines VALUES ($1, 1, $2, 100), ($1, 2, $3, -50)', [entry, cash.id, bank.id]);
  }), /must have balanced debit and credit lines/);
  assert.equal((await pool.query("SELECT 1 FROM journal_entries WHERE description = 'Unbalanced test'")).rowCount, 0);
});

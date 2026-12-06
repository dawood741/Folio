import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { after, test } from 'node:test';

const testUrl = process.env.TEST_DATABASE_URL;
if (!testUrl || !new URL(testUrl).pathname.endsWith('_test') || testUrl === process.env.DATABASE_URL) {
  throw new Error('Set TEST_DATABASE_URL to a separate migrated database whose name ends in _test.');
}
process.env.DATABASE_URL = testUrl;
const { pool, transaction } = await import('../server/db');
const { postEntry, reverseEntry } = await import('../server/ledger');
const { readWorkspace } = await import('../server/read');
const { createApp } = await import('../server/app');
const { hashPassword } = await import('../server/auth');

const companyId = 1;

after(() => pool.end());

test('posts and reverses a partial receipt, protecting allocations and preserving historical reports', async () => {
  const actor = 'Integration test';
  const unique = randomUUID();
  const dates = (await pool.query(`SELECT current_date::text AS today,
    (current_date - 1)::text AS yesterday, (current_date + 30)::text AS due`)).rows[0];
  const customer: number = (await pool.query("INSERT INTO contacts (name, kind, company_id) VALUES ($1, 'customer', $2) RETURNING id",
    ['Test customer ' + unique, companyId])).rows[0].id;
  const initial = await readWorkspace(companyId);
  const bank = initial.accounts.find(account => account.role === 'bank')!;
  const expectedBank = BigInt(bank.balance);
  const expectedRevenue = BigInt(initial.accounts.find(account => account.role === 'sales')!.balance);
  const sale = { kind: 'credit_sale', date: dates.yesterday, dueDate: dates.due, description: 'Test credit sale',
    amount: '10000', contactId: customer, reference: unique };
  const saleKey = randomUUID();
  const invoice = await postEntry(companyId, sale, actor, saleKey);
  assert.equal(await postEntry(companyId, sale, actor, saleKey), invoice);
  await assert.rejects(() => postEntry(companyId, { ...sale, amount: '9000' }, actor, saleKey), /already been used/);
  const receipt = { kind: 'receipt', date: dates.today, description: 'Test partial receipt',
    amount: '4000', documentId: invoice, accountId: bank.id };
  const paymentId = await postEntry(companyId, receipt, actor, randomUUID());
  const got = await readWorkspace(companyId);
  assert.equal(got.documents.find(doc => doc.id === invoice)?.outstanding, '600000');
  assert.equal(BigInt(got.accounts.find(account => account.id === bank.id)!.balance), expectedBank + 400000n);
  assert.equal(BigInt(got.accounts.find(account => account.role === 'sales')!.balance), expectedRevenue - 1000000n);
  const historical = await readWorkspace(companyId, dates.yesterday);
  assert.equal(historical.documents.find(doc => doc.id === invoice)?.outstanding, '1000000');

  const races = await Promise.allSettled([
    postEntry(companyId, { ...receipt, amount: '6000' }, actor, randomUUID()),
    postEntry(companyId, { ...receipt, amount: '6000' }, actor, randomUUID()),
  ]);
  assert.deepEqual(races.map(result => result.status).sort(), ['fulfilled', 'rejected']);
  const winner = races.find(result => result.status === 'fulfilled')!;
  await assert.rejects(() => reverseEntry(companyId, invoice, { date: dates.today, reason: 'Test order' }, actor), /Reverse linked payments/);
  await reverseEntry(companyId, winner.value, { date: dates.today, reason: 'Undo concurrent test receipt' }, actor);
  const reversal = await reverseEntry(companyId, paymentId, { date: dates.today, reason: 'Undo partial receipt' }, actor, randomUUID());
  const restored = await readWorkspace(companyId);
  assert.equal(restored.documents.find(doc => doc.id === invoice)?.outstanding, '1000000');
  assert.equal(restored.entries.find(entry => entry.id === reversal)?.reversalOf, paymentId);
  assert.equal(restored.entries.find(entry => entry.id === paymentId)?.reversedBy, reversal);
  assert.equal(BigInt(restored.accounts.find(account => account.id === bank.id)!.balance), expectedBank);
  assert.equal(restored.accounts.reduce((total, account) => total + BigInt(account.balance), 0n), 0n);
});

test('records a supplier payment and transfer, and rejects an unbalanced journal', async () => {
  const actor = 'Integration test';
  const date = (await pool.query('SELECT current_date::text AS date')).rows[0].date;
  const supplier = (await pool.query("INSERT INTO contacts (name, kind, company_id) VALUES ($1, 'supplier', $2) RETURNING id",
    ['Test supplier ' + randomUUID(), companyId])).rows[0].id;
  const snapshot = await readWorkspace(companyId);
  const bank = snapshot.accounts.find(account => account.role === 'bank')!;
  const cash = snapshot.accounts.find(account => account.role === 'cash')!;
  const billId = await postEntry(companyId, { kind: 'bill', date, dueDate: date, description: 'Test supplier bill', amount: '1000', contactId: supplier }, actor);
  await postEntry(companyId, { kind: 'payment', date, description: 'Test supplier payment', amount: '500', documentId: billId, accountId: bank.id }, actor);
  await postEntry(companyId, { kind: 'transfer', date, description: 'Test cash transfer', amount: '100', accountId: bank.id, toAccountId: cash.id }, actor);
  const result = await readWorkspace(companyId);
  assert.equal(result.documents.find(doc => doc.id === billId)?.outstanding, '50000');
  assert.equal(BigInt(result.accounts.find(account => account.id === bank.id)!.balance), BigInt(bank.balance) - 60000n);
  assert.equal(BigInt(result.accounts.find(account => account.id === cash.id)!.balance), BigInt(cash.balance) + 10000n);
  await assert.rejects(transaction(async db => {
    const entry = (await db.query(`INSERT INTO journal_entries (entry_date, kind, description, actor, company_id)
      VALUES (current_date, 'transfer', 'Unbalanced test', $1, $2) RETURNING id`, [actor, companyId])).rows[0].id;
    await db.query('INSERT INTO journal_lines (entry_id, position, account_id, amount, company_id) VALUES ($1, 1, $2, 100, $4), ($1, 2, $3, -50, $4)', [entry, cash.id, bank.id, companyId]);
  }), /must have balanced debit and credit lines/);
  assert.equal((await pool.query("SELECT 1 FROM journal_entries WHERE description = 'Unbalanced test'")).rowCount, 0);
});

test('administered users see only their company and lose sessions when access changes', async t => {
  const suffix = randomUUID();
  const adminEmail = 'admin-' + suffix + '@example.test';
  const clientEmail = 'client-' + suffix + '@example.test';
  const adminPassword = randomUUID();
  const newPassword = randomUUID();
  await pool.query('INSERT INTO folio_users (email, password_hash, company_id, is_platform_admin) VALUES ($1, $2, $3, true)',
    [adminEmail, await hashPassword(adminPassword), companyId]);

  const origin = 'http://127.0.0.1';
  const server = createApp({ production: false, demo: false, secure: false, origins: [origin] }).listen(0, '127.0.0.1');
  t.after(() => new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())));
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const baseUrl = origin + ':' + address.port + '/api';

  async function send(path: string, status: number, cookie = '', body?: object, method = body ? 'POST' : 'GET') {
    const response = await fetch(baseUrl + path, {
      method,
      headers: { origin, cookie, 'content-type': 'application/json', 'idempotency-key': randomUUID() },
      body: body && JSON.stringify(body),
    });
    const text = await response.text();
    assert.equal(response.status, status, method + ' ' + path + ' ' + text);
    return { data: text ? JSON.parse(text) : null, cookie: (response.headers.get('set-cookie') ?? '').split(';')[0] };
  }

  const admin = (await send('/login', 200, '', { email: adminEmail, password: adminPassword })).cookie;
  const companyName = 'Client workspace ' + suffix;
  const company = (await send('/admin/companies', 201, admin, { name: companyName, currency: 'USD' })).data;
  const { temporaryPassword } = (await send('/admin/users', 201, admin, { email: clientEmail, companyId: company.id })).data;
  const signedIn = await send('/login', 200, '', { email: clientEmail, password: temporaryPassword });
  assert.equal(signedIn.data.user.mustChangePassword, true);
  await send('/workspace', 403, signedIn.cookie);
  const client = (await send('/password', 200, signedIn.cookie, { currentPassword: temporaryPassword, newPassword })).cookie;
  await send('/workspace', 401, signedIn.cookie);
  await send('/admin', 403, client);
  await send('/admin/companies', 403, client, { name: 'Unauthorized', currency: 'USD' });

  const privateLedger = (await send('/workspace', 200, client)).data;
  assert.deepEqual(privateLedger.business, { name: companyName, currency: 'USD' });
  assert.equal(privateLedger.accounts.length, 7);
  assert.deepEqual(privateLedger.contacts, []);
  assert.deepEqual(privateLedger.entries, []);

  const adminContact = (await send('/contacts', 201, admin, { name: 'Private customer ' + suffix, kind: 'customer' })).data.id;
  const clientBank = privateLedger.accounts.find((account: { role: string }) => account.role === 'bank').id;
  const sale = { kind: 'credit_sale', date: privateLedger.today, dueDate: privateLedger.today,
    description: 'Private invoice', amount: '100.00', contactId: adminContact };
  await send('/entries', 400, client, sale);
  const adminInvoice = (await send('/entries', 201, admin, sale)).data.id;
  await send('/entries', 400, client, { kind: 'receipt', date: privateLedger.today, description: 'Private receipt',
    amount: '100.00', documentId: adminInvoice, accountId: clientBank });
  await send('/entries/' + adminInvoice + '/reverse', 404, client, { date: privateLedger.today, reason: 'Private reversal' });

  const clientContact = (await send('/contacts', 201, client, { name: 'Client customer ' + suffix, kind: 'customer' })).data.id;
  const clientInvoice = (await send('/entries', 201, client, { ...sale, contactId: clientContact })).data.id;
  const scoped = (await send('/workspace?asOf=' + privateLedger.today, 200, client)).data;
  assert.deepEqual(scoped.documents.map((document: { id: number }) => document.id), [clientInvoice]);
  assert.deepEqual(scoped.contacts.map((contact: { id: number }) => contact.id), [clientContact]);
  const directory = (await send('/admin', 200, admin)).data;
  const clientId = directory.users.find((user: { email: string }) => user.email === clientEmail).id;

  await send('/admin/users/' + clientId, 204, admin, { active: false }, 'PATCH');
  await send('/workspace', 401, client);
  await send('/login', 401, '', { email: clientEmail, password: newPassword });
  await send('/admin/users/' + clientId, 204, admin, { active: true }, 'PATCH');
  const restored = (await send('/login', 200, '', { email: clientEmail, password: newPassword })).cookie;
  const reset = await send('/admin/users/' + clientId + '/reset-password', 200, admin, undefined, 'POST');
  await send('/workspace', 401, restored);
  await send('/login', 401, '', { email: clientEmail, password: newPassword });
  const afterReset = await send('/login', 200, '', { email: clientEmail, password: reset.data.temporaryPassword });
  assert.equal(afterReset.data.user.mustChangePassword, true);
});

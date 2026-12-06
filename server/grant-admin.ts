import { pool } from './db';

try {
  const email = process.argv[2]?.trim().toLowerCase();
  if (!process.env.DATABASE_URL || !email) throw new Error('Set DATABASE_URL and run npm run admin:grant -- <existing-email>.');
  const { rowCount } = await pool.query(`UPDATE folio_users o SET is_platform_admin = true FROM companies c
    WHERE o.email = $1 AND o.company_id = c.id AND o.active AND NOT c.is_demo`, [email]);
  if (!rowCount) throw new Error('No active user with that email in a business workspace.');
  console.log('Platform administrator access granted.');
} finally {
  await pool.end();
}

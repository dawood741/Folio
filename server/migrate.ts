import { readFile, readdir } from 'node:fs/promises';
import { pool, transaction } from './db';

try {
  if (!process.env.DATABASE_URL) throw new Error('Set DATABASE_URL before applying migrations.');
  const directory = new URL('../netlify/database/migrations/', import.meta.url);
  await transaction(async (db) => {
    await db.query('SELECT pg_advisory_xact_lock(683119)');
    await db.query('CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())');
    for (const name of (await readdir(directory)).filter(file => file.endsWith('.sql')).sort()) {
      const migrationId = name.replace(/^[0-9]{14}_/, '');
      const applied = await db.query('SELECT 1 FROM schema_migrations WHERE name = $1', [migrationId]);
      if (applied.rowCount) continue;
      await db.query(await readFile(new URL(name, directory), 'utf8'));
      await db.query('INSERT INTO schema_migrations (name) VALUES ($1)', [migrationId]);
      console.log('Applied', name);
    }
  });
} finally {
  await pool.end();
}

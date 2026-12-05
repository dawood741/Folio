import pg, { type PoolClient } from 'pg';

export let pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });

export function connectHostedDatabase(connectionString: string) {
  pool = new pg.Pool({ connectionString, max: 3 });
  pool.on('error', error => console.error('PostgreSQL idle connection failed', error.name));
}
export type Database = Pick<PoolClient, 'query'>;

export async function transaction<T>(work: (client: PoolClient) => Promise<T>, readOnly = false): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query(readOnly ? 'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY' : 'BEGIN');
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

export class LedgerError extends Error {
  constructor(message: string, public status = 400) { super(message); }
}

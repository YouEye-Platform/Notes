import { Pool, type QueryResult } from "pg";

let pool: Pool | null = null;

function getPool(): Pool {
  if (pool) return pool;
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error("DATABASE_URL environment variable is required");
  pool = new Pool({ connectionString, max: 10, idleTimeoutMillis: 30000, connectionTimeoutMillis: 5000 });
  return pool;
}

export async function query<T extends Record<string, unknown> = Record<string, unknown>>(
  text: string,
  params?: unknown[]
): Promise<QueryResult<T>> {
  const client = getPool();
  return client.query<T>(text, params);
}

export async function getOne<T extends Record<string, unknown> = Record<string, unknown>>(
  text: string,
  params?: unknown[]
): Promise<T | null> {
  const result = await query<T>(text, params);
  return result.rows[0] ?? null;
}

export async function getMany<T extends Record<string, unknown> = Record<string, unknown>>(
  text: string,
  params?: unknown[]
): Promise<T[]> {
  const result = await query<T>(text, params);
  return result.rows;
}

export type Query = typeof query;

/**
 * Runs `work` while this process alone holds the advisory lock `key` in the app's database.
 * The lock belongs to the connection, not to a transaction: each statement commits by itself,
 * so `work` never holds locks on two tables that a request takes in the other order.
 */
export async function withLock<T>(key: number, work: (query: Query) => Promise<T>): Promise<T> {
  const client = await getPool().connect();
  // A checked-out connection that is lost between two statements emits "error", which
  // would be an uncaught exception. The next statement on it fails and reports the loss.
  client.on("error", () => {});
  try {
    // The timeouts end the wait for a holder that is gone without closing its connection.
    await client.query(`
      SET idle_session_timeout = '30s';
      SET lock_timeout = '60s';
      SELECT pg_advisory_lock(${key})
    `);
    return await work((text, params) => client.query(text, params));
  } finally {
    // Closing the connection gives up the lock and the settings, also after a failure.
    client.release(true);
  }
}

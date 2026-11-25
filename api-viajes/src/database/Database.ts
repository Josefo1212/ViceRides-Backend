import { Pool, type PoolClient, type QueryResult, type QueryResultRow } from 'pg';
import type { Config } from '../config/env.js';

/**
 * Acceso a PostgreSQL con un único pool (endpoint *pooled* de Neon en runtime).
 * `010` solo lo necesita para arrancar y responder `/readyz`; los repositorios
 * de viajes usan `query` y `transaction` a partir de `011`.
 */
export class Database {
  private readonly pool: Pool;

  constructor(config: Config) {
    this.pool = new Pool({
      connectionString: config.DATABASE_URL,
      max: config.DB_POOL_MAX,
      connectionTimeoutMillis: config.DB_CONNECTION_TIMEOUT_MS,
      statement_timeout: config.DB_STATEMENT_TIMEOUT_MS,
      application_name: config.SERVICE_NAME,
    });
  }

  query<T extends QueryResultRow = QueryResultRow>(
    text: string,
    params: unknown[] = [],
  ): Promise<QueryResult<T>> {
    return this.pool.query<T>(text, params);
  }

  async transaction<T>(run: (client: PoolClient) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const result = await run(client);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  /** Comprobación de readiness: `SELECT 1` con timeout. Nunca lanza (FR-014). */
  async ping(): Promise<boolean> {
    try {
      await this.pool.query('SELECT 1');
      return true;
    } catch {
      return false;
    }
  }

  async close(): Promise<void> {
    await this.pool.end();
  }
}

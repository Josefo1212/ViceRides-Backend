import { Pool, type QueryResult, type QueryResultRow } from 'pg';
import type { Config } from '../config/env.js';

/**
 * Acceso a PostgreSQL con un único pool (endpoint *pooled* de Neon en runtime).
 *
 * `cache-service` es **solo lectura** (Art. 1.3): expone `query` para `SELECT`
 * y **no** ofrece `transaction` ni ninguna vía de escritura. El pool se cierra
 * en el apagado ordenado.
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

  /** Comprobación de readiness: `SELECT 1` con timeout. Nunca lanza. */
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

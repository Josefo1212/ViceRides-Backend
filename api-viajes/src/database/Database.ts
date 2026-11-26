import type { Pool, PoolClient, QueryResult, QueryResultRow } from 'pg';
import { createPool, type DatabaseConfig } from '../config/database.js';

/**
 * Acceso a PostgreSQL con un único pool (endpoint *pooled* de Neon en runtime).
 * `010` solo lo necesita para arrancar y responder `/readyz`; los repositorios
 * de viajes usan `query` y `transaction` a partir de `011`.
 */
export class Database {
  private readonly pool: Pool;

  /**
   * Recibe el `Pool` creado en `config/database.ts`. Se admite también la
   * configuración directa para no romper los arneses de integración existentes.
   */
  constructor(source: Pool | DatabaseConfig) {
    this.pool = 'DATABASE_URL' in source ? createPool(source) : source;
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

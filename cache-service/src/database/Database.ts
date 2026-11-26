import type { Pool, QueryResult, QueryResultRow } from 'pg';
import { createPool, type DatabaseConfig } from '../config/database.js';

/**
 * Acceso a PostgreSQL con un único pool (endpoint *pooled* de Neon en runtime).
 *
 * `cache-service` es **solo lectura** (Art. 1.3): expone `query` para `SELECT`
 * y **no** ofrece `transaction` ni ninguna vía de escritura. El pool se cierra
 * en el apagado ordenado.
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

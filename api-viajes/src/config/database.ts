import { Pool } from 'pg';
import type { Config } from './env.js';

/**
 * Configuración de la conexión (patrón Payroll-Backend): este archivo crea el
 * `Pool`; `src/database/Database.ts` solo consume el pool ya construido.
 * El resto de variables siguen validándose en `config/env.ts`.
 */
export type DatabaseConfig = Pick<
  Config,
  | 'DATABASE_URL'
  | 'DB_POOL_MAX'
  | 'DB_CONNECTION_TIMEOUT_MS'
  | 'DB_STATEMENT_TIMEOUT_MS'
  | 'SERVICE_NAME'
>;

export const createPool = (config: DatabaseConfig): Pool =>
  new Pool({
    connectionString: config.DATABASE_URL,
    max: config.DB_POOL_MAX,
    connectionTimeoutMillis: config.DB_CONNECTION_TIMEOUT_MS,
    statement_timeout: config.DB_STATEMENT_TIMEOUT_MS,
    application_name: config.SERVICE_NAME,
  });

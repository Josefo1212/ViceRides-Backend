import { describe, expect, it, vi } from 'vitest';
import type { Config } from '../../src/config/env.js';
import { createPool } from '../../src/config/database.js';
import { Database } from '../../src/database/Database.js';

type DatabaseConfig = Pick<
  Config,
  | 'DATABASE_URL'
  | 'DB_POOL_MAX'
  | 'DB_CONNECTION_TIMEOUT_MS'
  | 'DB_STATEMENT_TIMEOUT_MS'
  | 'SERVICE_NAME'
>;

const config = (): DatabaseConfig => ({
  DATABASE_URL: 'postgresql://usuario:clave@127.0.0.1:5432/vicego',
  DB_POOL_MAX: 7,
  DB_CONNECTION_TIMEOUT_MS: 1234,
  DB_STATEMENT_TIMEOUT_MS: 2345,
  SERVICE_NAME: 'cache-service',
});

describe('configuración de la conexión (patrón payroll)', () => {
  it('config/database crea el pool con los parámetros de conexión', async () => {
    const pool = createPool(config());

    expect(pool.options.max).toBe(7);
    expect(pool.options.connectionTimeoutMillis).toBe(1234);
    expect(pool.options.statement_timeout).toBe(2345);
    expect(pool.options.application_name).toBe('cache-service');

    await pool.end();
  });

  it('Database recibe el pool ya creado y delega query y ping', async () => {
    const query = vi.fn(async () => ({ rows: [{ ok: 1 }] }));
    const database = new Database({ query } as never);

    await database.query('SELECT 1');
    expect(query).toHaveBeenCalledWith('SELECT 1', []);
    expect(await database.ping()).toBe(true);
  });
});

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
  DB_POOL_MAX: 4,
  DB_CONNECTION_TIMEOUT_MS: 1500,
  DB_STATEMENT_TIMEOUT_MS: 2500,
  SERVICE_NAME: 'auth-service',
});

describe('configuración de la conexión (patrón payroll)', () => {
  it('config/database crea el pool con los parámetros de conexión', async () => {
    const pool = createPool(config());

    expect(pool.options.max).toBe(4);
    expect(pool.options.connectionTimeoutMillis).toBe(1500);
    expect(pool.options.statement_timeout).toBe(2500);
    expect(pool.options.application_name).toBe('auth-service');

    await pool.end();
  });

  it('Database recibe el pool y delega query, ping y transacciones', async () => {
    const client = {
      query: vi.fn(async () => ({ rows: [] })),
      release: vi.fn(),
    };
    const pool = {
      query: vi.fn(async () => ({ rows: [{ ok: 1 }] })),
      connect: vi.fn(async () => client),
    };
    const database = new Database(pool as never);

    await database.query('SELECT 1');
    expect(await database.ping()).toBe(true);
    expect(await database.transaction(async () => 'ok')).toBe('ok');

    expect(client.query.mock.calls.map((call) => call[0])).toEqual(['BEGIN', 'COMMIT']);
    expect(client.release).toHaveBeenCalledOnce();
  });
});

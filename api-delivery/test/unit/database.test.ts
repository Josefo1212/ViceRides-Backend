import { describe, expect, it, vi } from 'vitest';
import { createClient } from '../../src/config/database.js';
import type { Config } from '../../src/config/env.js';
import { createDatabase } from '../../src/database/Database.js';

type DatabaseConfig = Pick<
  Config,
  'MONGO_URI' | 'MONGO_DB_NAME' | 'MONGODB_TIMEOUT_MS' | 'MONGODB_MAX_POOL_SIZE'
>;

const config = (): DatabaseConfig => ({
  MONGO_URI: 'mongodb://127.0.0.1:27017',
  MONGO_DB_NAME: 'db_delivery',
  MONGODB_TIMEOUT_MS: 5000,
  MONGODB_MAX_POOL_SIZE: 10,
});

const fakeClient = () => {
  const calls = { connect: 0, close: 0, commands: [] as object[], dbNames: [] as string[] };
  const collection = { name: 'schema_meta' };
  const client = {
    connect: vi.fn(async () => {
      calls.connect += 1;
      return client;
    }),
    db: vi.fn((name: string) => {
      calls.dbNames.push(name);
      return {
        command: async (command: object) => {
          calls.commands.push(command);
          return { ok: 1 };
        },
        collection: () => collection,
      };
    }),
    close: vi.fn(async () => {
      calls.close += 1;
    }),
  };
  return { client, calls, collection };
};

describe('configuración de la conexión (patrón payroll)', () => {
  it('config/database crea el cliente con la URI, el timeout y el pool', () => {
    const { client } = fakeClient();
    const factory = vi.fn(() => client as never);

    createClient(config(), factory);

    expect(factory).toHaveBeenCalledWith('mongodb://127.0.0.1:27017', {
      serverSelectionTimeoutMS: 5000,
      maxPoolSize: 10,
    });
  });

  it('createDatabase acepta la conexión ya creada por config/database', async () => {
    const { client, calls } = fakeClient();
    const database = createDatabase({ client: client as never, dbName: 'db_delivery' });

    await database.connect();
    await database.ping();

    expect(calls.connect).toBe(1);
    expect(calls.commands).toEqual([{ ping: 1 }]);
  });
});

describe('cliente MongoDB (T-004 / FR-003 / AC-003)', () => {
  it('usa la URI, la base propia y un pool/timeout pequeños', async () => {
    const { client } = fakeClient();
    const factory = vi.fn(() => client as never);

    createDatabase(config(), factory);

    expect(factory).toHaveBeenCalledWith('mongodb://127.0.0.1:27017', {
      serverSelectionTimeoutMS: 5000,
      maxPoolSize: 10,
    });
    await Promise.resolve();
  });

  it('conecta y hace ping una sola vez, y expone colecciones de db_delivery', async () => {
    const { client, calls, collection } = fakeClient();
    const database = createDatabase(config(), () => client as never);

    await database.connect();
    await database.connect();
    await database.ping();
    expect(database.collection('schema_meta')).toBe(collection);

    expect(calls.connect).toBe(1);
    expect(calls.commands).toEqual([{ ping: 1 }]);
    expect(calls.dbNames).toEqual(['db_delivery', 'db_delivery']);
  });

  it('cierra el cliente de forma idempotente', async () => {
    const { client, calls } = fakeClient();
    const database = createDatabase(config(), () => client as never);

    await database.connect();
    await database.close();
    await database.close();

    expect(calls.close).toBe(1);
  });
});

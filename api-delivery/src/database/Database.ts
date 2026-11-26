import type { Collection, Db, Document } from 'mongodb';
import type { DatabaseConfig, MongoClientFactory } from '../config/database.js';
import { createConnection } from '../config/database.js';

/** Adaptador propio: el resto del servicio no conoce el driver directamente. */
export interface Database {
  connect(): Promise<void>;
  ping(): Promise<void>;
  db(): Db;
  collection<TSchema extends Document = Document>(name: string): Collection<TSchema>;
  close(): Promise<void>;
}

/**
 * Adaptador sobre la conexión creada en `config/database.ts`. Se admite también
 * la configuración directa para no romper las pruebas unitarias con doble del
 * driver.
 */
export const createDatabase = (
  source: DatabaseConfig | ReturnType<typeof createConnection>,
  factory?: MongoClientFactory,
): Database => {
  const connection = 'client' in source ? source : createConnection(source, factory);
  const { client, dbName } = connection;
  let connected = false;

  const getDb = (): Db => client.db(dbName);

  return {
    connect: async () => {
      if (connected) return;
      await client.connect();
      connected = true;
    },
    ping: async () => {
      await getDb().command({ ping: 1 });
    },
    db: getDb,
    collection: <TSchema extends Document = Document>(name: string): Collection<TSchema> =>
      getDb().collection<TSchema>(name),
    close: async () => {
      if (!connected) return;
      await client.close();
      connected = false;
    },
  };
};

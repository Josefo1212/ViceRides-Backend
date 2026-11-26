import { MongoClient } from 'mongodb';
import type { Collection, Db, Document, MongoClientOptions } from 'mongodb';
import type { Config } from '../config/env.js';

export type DatabaseConfig = Pick<
  Config,
  'MONGO_URI' | 'MONGO_DB_NAME' | 'MONGODB_TIMEOUT_MS' | 'MONGODB_MAX_POOL_SIZE'
>;

/** Adaptador propio: el resto del servicio no conoce el driver directamente. */
export interface Database {
  connect(): Promise<void>;
  ping(): Promise<void>;
  db(): Db;
  collection<TSchema extends Document = Document>(name: string): Collection<TSchema>;
  close(): Promise<void>;
}

export type MongoClientFactory = (uri: string, options: MongoClientOptions) => MongoClient;

const defaultFactory: MongoClientFactory = (uri, options) => new MongoClient(uri, options);

/**
 * Cliente MongoDB (driver oficial, sin ORM). Pool pequeño y timeout de
 * selección configurables para absorber el arranque en frío de Atlas.
 * El `factory` existe solo para las pruebas unitarias con doble del driver.
 */
export const createDatabase = (
  config: DatabaseConfig,
  factory: MongoClientFactory = defaultFactory,
): Database => {
  const client = factory(config.MONGO_URI, {
    serverSelectionTimeoutMS: config.MONGODB_TIMEOUT_MS,
    maxPoolSize: config.MONGODB_MAX_POOL_SIZE,
  });
  let connected = false;

  const getDb = (): Db => client.db(config.MONGO_DB_NAME);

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

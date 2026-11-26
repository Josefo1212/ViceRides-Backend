import { MongoClient, type MongoClientOptions } from 'mongodb';
import type { Config } from './env.js';

/**
 * Configuración de la conexión (patrón Payroll-Backend): este archivo crea el
 * `MongoClient`; `src/database/Database.ts` solo consume el cliente ya creado.
 * El resto de variables siguen validándose en `config/env.ts`.
 */
export type DatabaseConfig = Pick<
  Config,
  'MONGO_URI' | 'MONGO_DB_NAME' | 'MONGODB_TIMEOUT_MS' | 'MONGODB_MAX_POOL_SIZE'
>;

export type MongoClientFactory = (uri: string, options: MongoClientOptions) => MongoClient;

export const defaultFactory: MongoClientFactory = (uri, options) => new MongoClient(uri, options);

export const createClient = (
  config: DatabaseConfig,
  factory: MongoClientFactory = defaultFactory,
): MongoClient =>
  factory(config.MONGO_URI, {
    serverSelectionTimeoutMS: config.MONGODB_TIMEOUT_MS,
    maxPoolSize: config.MONGODB_MAX_POOL_SIZE,
  });

/** Conexión lista para el adaptador: cliente + base propia del servicio. */
export interface DatabaseConnection {
  readonly client: MongoClient;
  readonly dbName: string;
}

export const createConnection = (
  config: DatabaseConfig,
  factory: MongoClientFactory = defaultFactory,
): DatabaseConnection => ({
  client: createClient(config, factory),
  dbName: config.MONGO_DB_NAME,
});

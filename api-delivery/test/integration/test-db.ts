import { config as loadDotenv } from 'dotenv';

loadDotenv({ quiet: true });

export interface TestMongoConfig {
  readonly enabled: boolean;
  readonly uri?: string;
  readonly dbName?: string;
  readonly reason?: string;
}

/** Bases que nunca pueden ser destino de las pruebas de integración. */
const RESERVADAS = new Set(['admin', 'config', 'local', 'ViceGo', 'db_delivery']);

/**
 * Guarda de Q3: las pruebas solo pueden escribir en una base `*_test`
 * explícitamente distinta de `MONGO_URI`. Nunca se usa la cadena principal,
 * producción ni el DW. La decisión es pura (no toca la red) para poder
 * verificar también el caso "sin variable" en verde.
 */
export const testMongoConfig = (env: NodeJS.ProcessEnv = process.env): TestMongoConfig => {
  const uri = env.MONGODB_TEST_URI;
  if (uri === undefined || uri.trim().length === 0) {
    return {
      enabled: false,
      reason: 'MONGODB_TEST_URI no definida: se omiten las pruebas de integración MongoDB',
    };
  }
  if (!uri.startsWith('mongodb')) {
    return {
      enabled: false,
      reason: 'MONGODB_TEST_URI debe empezar por mongodb:// o mongodb+srv://',
    };
  }
  if (env.MONGO_URI !== undefined && uri === env.MONGO_URI) {
    return { enabled: false, reason: 'MONGODB_TEST_URI no puede ser la cadena de MONGO_URI' };
  }

  let dbName: string;
  try {
    dbName = decodeURIComponent(new URL(uri).pathname.slice(1));
  } catch {
    return { enabled: false, reason: 'MONGODB_TEST_URI no es una URL válida' };
  }
  if (dbName.length === 0 || !dbName.endsWith('_test')) {
    return { enabled: false, reason: `MONGODB_TEST_URI debe apuntar a una BD *_test (${dbName})` };
  }
  if (RESERVADAS.has(dbName) || dbName === env.MONGO_DB_NAME) {
    return { enabled: false, reason: `BD de prueba reservada o igual a la principal (${dbName})` };
  }
  return { enabled: true, uri, dbName };
};

import { describe, expect, it } from 'vitest';
import { testMongoConfig } from './test-db.js';

describe('T-016 / AC-016: guarda de la BD de integración', () => {
  it('sin MONGODB_TEST_URI queda deshabilitada con aviso explícito', () => {
    const resultado = testMongoConfig({});
    expect(resultado.enabled).toBe(false);
    expect(resultado.reason).toContain('MONGODB_TEST_URI');
    expect(resultado.reason).toContain('se omiten');
  });

  it('acepta una BD *_test distinta de la principal', () => {
    expect(
      testMongoConfig({
        MONGO_URI: 'mongodb://127.0.0.1:27017/db_delivery',
        MONGO_DB_NAME: 'db_delivery',
        MONGODB_TEST_URI: 'mongodb://127.0.0.1:27017/db_delivery_test',
      }),
    ).toMatchObject({ enabled: true, dbName: 'db_delivery_test' });
  });

  it.each([
    [
      'la cadena principal',
      {
        MONGO_URI: 'mongodb://127.0.0.1:27017/db_delivery',
        MONGODB_TEST_URI: 'mongodb://127.0.0.1:27017/db_delivery',
      },
    ],
    ['ViceGo', { MONGODB_TEST_URI: 'mongodb://127.0.0.1:27017/ViceGo' }],
    ['sin sufijo _test', { MONGODB_TEST_URI: 'mongodb://127.0.0.1:27017/db_delivery' }],
    ['esquema no mongo', { MONGODB_TEST_URI: 'postgres://127.0.0.1:5432/db_delivery_test' }],
  ])('rechaza %s', (_caso, env) => {
    const resultado = testMongoConfig(env);
    expect(resultado.enabled).toBe(false);
    expect(resultado.reason).toBeTypeOf('string');
  });
});

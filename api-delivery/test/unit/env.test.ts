import { describe, expect, it } from 'vitest';
import { ConfigError, loadConfig } from '../../src/config/env.js';

const validEnv = (): NodeJS.ProcessEnv => ({
  JWT_ISSUER: 'viceRides-auth',
  JWT_AUDIENCE: 'viceRides',
  MONGO_URI: 'mongodb://127.0.0.1:27017',
});

describe('configuración de api-delivery (T-002 / AC-002 / FR-002)', () => {
  it('acepta la configuración mínima y aplica los valores por defecto', () => {
    const config = loadConfig(validEnv());

    expect(config.PORT).toBe(3003);
    expect(config.GRPC_PORT).toBe(50054);
    expect(config.MONGO_DB_NAME).toBe('db_delivery');
    expect(config.AUTH_GRPC_ADDRESS).toBe('127.0.0.1:50051');
    expect(config.CACHE_GRPC_ADDRESS).toBe('127.0.0.1:50052');
    expect(config.AUTH_GRPC_TIMEOUT_MS).toBe(2000);
    expect(config.CACHE_GRPC_TIMEOUT_MS).toBe(2000);
    expect(config.MONGODB_TIMEOUT_MS).toBe(5000);
    expect(config.MONGODB_MAX_POOL_SIZE).toBe(10);
    expect(config.MONGODB_TEST_URI).toBeUndefined();
    expect(Object.isFrozen(config)).toBe(true);
  });

  it.each(['JWT_ISSUER', 'JWT_AUDIENCE', 'MONGO_URI'] as const)(
    'falla sin %s, nombrando la variable sin revelar valores',
    (variable) => {
      const env = validEnv();
      delete env[variable];
      env.SECRET_VALUE = 'no-debe-aparecer';

      expect(() => loadConfig(env)).toThrow(ConfigError);
      try {
        loadConfig(env);
      } catch (error) {
        const message = (error as Error).message;
        expect(message).toContain(variable);
        expect(message).not.toContain('no-debe-aparecer');
        expect(message).not.toContain('mongodb://127.0.0.1:27017');
      }
    },
  );

  it('rechaza direcciones gRPC y puertos mal formados', () => {
    expect(() => loadConfig({ ...validEnv(), CACHE_GRPC_ADDRESS: 'sin-puerto' })).toThrow(
      ConfigError,
    );
    expect(() => loadConfig({ ...validEnv(), PORT: '70000' })).toThrow(ConfigError);
  });

  it('nunca define DATABASE_URL ni conecta con Neon', () => {
    const config = loadConfig({
      ...validEnv(),
      DATABASE_URL: 'postgresql://usuario:password@host/neondb',
    });

    expect(config).not.toHaveProperty('DATABASE_URL');
    expect(JSON.stringify(config)).not.toContain('postgresql://');
  });

  it('acepta MONGODB_TEST_URI como variable opcional', () => {
    const config = loadConfig({ ...validEnv(), MONGODB_TEST_URI: 'mongodb://127.0.0.1:27018' });
    expect(config.MONGODB_TEST_URI).toBe('mongodb://127.0.0.1:27018');
  });

  it('ignora los nombres previos MONGODB_URI y MONGODB_DB', () => {
    const config = loadConfig({
      ...validEnv(),
      MONGODB_URI: 'mongodb://legacy:27017',
      MONGODB_DB: 'legacy_db',
    });

    expect(config.MONGO_DB_NAME).toBe('db_delivery');
    expect(config).not.toHaveProperty('MONGODB_URI');
    expect(config).not.toHaveProperty('MONGODB_DB');
  });
});

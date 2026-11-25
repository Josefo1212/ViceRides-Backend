import { describe, expect, it } from 'vitest';
import { ConfigError, loadConfig } from '../../src/config/env.js';

const validEnv = {
  DATABASE_URL: 'postgresql://user:pass@host/db?sslmode=require',
  CACHE_ADMIN_TOKEN: 'token-de-prueba',
};

describe('config/env', () => {
  it('AC-001/NFR-001: aplica defaults y devuelve un objeto congelado', () => {
    const config = loadConfig(validEnv);
    expect(config.SERVICE_NAME).toBe('cache-service');
    expect(config.NODE_ENV).toBe('development');
    expect(config.HOST).toBe('0.0.0.0');
    expect(config.PORT).toBe(3004);
    expect(config.GRPC_PORT).toBe(50_052);
    expect(config.LOG_LEVEL).toBe('info');
    expect(config.CACHE_REFRESH_SECONDS).toBe(300);
    expect(Object.isFrozen(config)).toBe(true);
  });

  it('AC-002: falla si falta DATABASE_URL y nombra la variable', () => {
    expect(() => loadConfig({})).toThrowError(ConfigError);
    try {
      loadConfig({});
    } catch (error) {
      expect((error as ConfigError).message).toContain('DATABASE_URL');
    }
  });

  it('AC-002: rechaza una DATABASE_URL que no es PostgreSQL', () => {
    expect(() => loadConfig({ DATABASE_URL: 'mysql://user:pass@host/db' })).toThrowError(
      /DATABASE_URL/,
    );
  });

  it('AC-002/NFR-009: nunca expone el valor de la variable', () => {
    const secret = 'mysql://user:supersecreto@host/db';
    try {
      loadConfig({ DATABASE_URL: secret });
    } catch (error) {
      expect((error as Error).message).not.toContain('supersecreto');
    }
  });

  it('T-002: coacciona los overrides numéricos', () => {
    const config = loadConfig({
      ...validEnv,
      PORT: '3999',
      GRPC_PORT: '50999',
      DB_POOL_MAX: '8',
      CACHE_REFRESH_SECONDS: '60',
    });
    expect(config.PORT).toBe(3999);
    expect(config.GRPC_PORT).toBe(50_999);
    expect(config.DB_POOL_MAX).toBe(8);
    expect(config.CACHE_REFRESH_SECONDS).toBe(60);
  });

  it('T-002: acepta CACHE_REFRESH_SECONDS=0 (desactiva la recarga)', () => {
    expect(loadConfig({ ...validEnv, CACHE_REFRESH_SECONDS: '0' }).CACHE_REFRESH_SECONDS).toBe(0);
  });

  it('T-002: rechaza un valor fuera de rango y nombra la variable', () => {
    expect(() => loadConfig({ ...validEnv, CACHE_REFRESH_SECONDS: '-1' })).toThrowError(
      /CACHE_REFRESH_SECONDS/,
    );
    expect(() => loadConfig({ ...validEnv, PORT: '0' })).toThrowError(/PORT/);
  });

  it('AC-014: CACHE_ADMIN_TOKEN es obligatoria y nombra la variable', () => {
    expect(() => loadConfig({ DATABASE_URL: validEnv.DATABASE_URL })).toThrowError(
      /CACHE_ADMIN_TOKEN/,
    );
    expect(() => loadConfig({ ...validEnv, CACHE_ADMIN_TOKEN: '   ' })).toThrowError(
      /CACHE_ADMIN_TOKEN/,
    );
    expect(loadConfig(validEnv).CACHE_ADMIN_TOKEN).toBe('token-de-prueba');
  });
});

import { describe, expect, it } from 'vitest';
import { ConfigError, loadConfig } from '../../src/config/env.js';

const validEnv = {
  DATABASE_URL: 'postgresql://user:pass@host/db?sslmode=require',
};

describe('config/env', () => {
  it('AC-001/NFR-006: aplica defaults y devuelve un objeto congelado', () => {
    const config = loadConfig(validEnv);
    expect(config.PORT).toBe(3002);
    expect(config.SERVICE_NAME).toBe('api-viajes');
    expect(config.NODE_ENV).toBe('development');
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

  it('NFR-006/AC-002: nunca expone el valor de la variable', () => {
    const secret = 'mysql://user:supersecreto@host/db';
    try {
      loadConfig({ DATABASE_URL: secret });
    } catch (error) {
      expect((error as Error).message).not.toContain('supersecreto');
    }
  });

  it('FR-002: aplica los defaults de los clientes gRPC internos', () => {
    const config = loadConfig(validEnv);
    expect(config.CACHE_GRPC_ADDRESS).toBe('127.0.0.1:50052');
    expect(config.CACHE_GRPC_TIMEOUT_MS).toBe(2000);
    expect(config.AUTH_GRPC_ADDRESS).toBe('127.0.0.1:50051');
    expect(config.AUTH_GRPC_TIMEOUT_MS).toBe(2000);
  });

  it('FR-002: aplica los defaults de verificación JWT (sin claves propias)', () => {
    const config = loadConfig(validEnv);
    expect(config.JWT_ALG).toBe('EdDSA');
    expect(config.JWT_ISSUER).toBe('viceRides-auth');
    expect(config.JWT_AUDIENCE).toBe('viceRides');
  });

  it('FR-002: no expone variables de claves, credencial interna ni argon2', () => {
    const config = loadConfig(validEnv) as Record<string, unknown>;
    expect(config.JWT_PRIVATE_KEY).toBeUndefined();
    expect(config.JWT_PUBLIC_KEY).toBeUndefined();
    expect(config.CACHE_ADMIN_TOKEN).toBeUndefined();
    expect(config.ARGON2_MEMORY_KIB).toBeUndefined();
  });

  it('FR-021: coacciona los overrides numéricos y booleanos del endurecimiento HTTP', () => {
    const config = loadConfig({
      ...validEnv,
      HTTP_BODY_LIMIT_BYTES: '1024',
      HTTP_TRUST_PROXY: 'false',
    });
    expect(config.HTTP_BODY_LIMIT_BYTES).toBe(1024);
    expect(config.HTTP_TRUST_PROXY).toBe(false);
  });

  it('FR-002: rechaza una dirección gRPC mal formada y nombra la variable', () => {
    expect(() => loadConfig({ ...validEnv, CACHE_GRPC_ADDRESS: 'sin-puerto' })).toThrowError(
      /CACHE_GRPC_ADDRESS/,
    );
  });
});

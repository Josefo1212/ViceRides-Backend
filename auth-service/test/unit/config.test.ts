import { generateKeyPairSync } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { ConfigError, loadConfig } from '../../src/config/env.js';

// Par Ed25519 efímero para las pruebas: nunca se versiona (el real vive en `.env`).
const { privateKey, publicKey } = generateKeyPairSync('ed25519');
const escapedPem = (key: typeof privateKey, type: 'pkcs8' | 'spki'): string =>
  key.export({ type, format: 'pem' }).toString().trim().replace(/\n/g, '\\n');

const validEnv = {
  DATABASE_URL: 'postgresql://user:pass@host/db?sslmode=require',
  JWT_PRIVATE_KEY: escapedPem(privateKey, 'pkcs8'),
  JWT_PUBLIC_KEY: escapedPem(publicKey, 'spki'),
  CACHE_ADMIN_TOKEN: 'token-de-prueba-no-secreto',
};

describe('config/env', () => {
  it('AC-001/NFR-006: aplica defaults y devuelve un objeto congelado', () => {
    const config = loadConfig(validEnv);
    expect(config.PORT).toBe(3001);
    expect(config.SERVICE_NAME).toBe('auth-service');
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

  it('T-001: aplica los defaults de seguridad (argon2 y bloqueo)', () => {
    const config = loadConfig(validEnv);
    expect(config.ARGON2_MEMORY_KIB).toBe(19_456);
    expect(config.ARGON2_TIME_COST).toBe(2);
    expect(config.ARGON2_PARALLELISM).toBe(1);
    expect(config.AUTH_MAX_INTENTOS).toBe(5);
    expect(config.AUTH_BLOQUEO_MINUTOS).toBe(15);
    expect(config.AUTH_PASSWORD_MIN_LENGTH).toBe(8);
  });

  it('T-001: coacciona los overrides numéricos', () => {
    const config = loadConfig({ ...validEnv, ARGON2_TIME_COST: '3', AUTH_MAX_INTENTOS: '4' });
    expect(config.ARGON2_TIME_COST).toBe(3);
    expect(config.AUTH_MAX_INTENTOS).toBe(4);
  });

  it('T-001: rechaza un valor fuera de rango y nombra la variable', () => {
    expect(() => loadConfig({ ...validEnv, ARGON2_TIME_COST: '0' })).toThrowError(
      /ARGON2_TIME_COST/,
    );
    expect(() => loadConfig({ ...validEnv, AUTH_PASSWORD_MIN_LENGTH: '4' })).toThrowError(
      /AUTH_PASSWORD_MIN_LENGTH/,
    );
  });

  it('T-001: aplica los defaults de JWT y cookie', () => {
    const config = loadConfig(validEnv);
    expect(config.JWT_ALG).toBe('EdDSA');
    expect(config.JWT_KID).toBe('auth-1');
    expect(config.JWT_ISSUER).toBe('viceRides-auth');
    expect(config.JWT_AUDIENCE).toBe('viceRides');
    expect(config.ACCESS_TOKEN_TTL_MIN).toBe(15);
    expect(config.REFRESH_TOKEN_TTL_DIAS).toBe(7);
    expect(config.REFRESH_COOKIE_NAME).toBe('vr_refresh');
    expect(config.REFRESH_COOKIE_PATH).toBe('/api/auth');
    expect(config.COOKIE_SECURE).toBe(true);
  });

  it('T-001: normaliza los saltos de línea escapados del PEM', () => {
    const config = loadConfig(validEnv);
    expect(config.JWT_PRIVATE_KEY).toContain('\n');
    expect(config.JWT_PRIVATE_KEY).not.toContain('\\n');
    expect(config.JWT_PUBLIC_KEY.startsWith('-----BEGIN PUBLIC KEY-----\n')).toBe(true);
  });

  it('T-001: exige las claves JWT y nombra la que falta', () => {
    expect(() =>
      loadConfig({ DATABASE_URL: validEnv.DATABASE_URL, JWT_PUBLIC_KEY: validEnv.JWT_PUBLIC_KEY }),
    ).toThrowError(/JWT_PRIVATE_KEY/);
    expect(() =>
      loadConfig({
        DATABASE_URL: validEnv.DATABASE_URL,
        JWT_PRIVATE_KEY: validEnv.JWT_PRIVATE_KEY,
      }),
    ).toThrowError(/JWT_PUBLIC_KEY/);
  });

  it('T-001: interpreta COOKIE_SECURE=false como booleano falso', () => {
    const config = loadConfig({ ...validEnv, COOKIE_SECURE: 'false' });
    expect(config.COOKIE_SECURE).toBe(false);
  });

  it('AC-012: exige CACHE_ADMIN_TOKEN y nombra la variable sin exponer el valor', () => {
    const sinToken: NodeJS.ProcessEnv = { ...validEnv };
    delete sinToken.CACHE_ADMIN_TOKEN;
    expect(() => loadConfig(sinToken)).toThrowError(ConfigError);
    try {
      loadConfig(sinToken);
    } catch (error) {
      const message = (error as ConfigError).message;
      expect(message).toContain('CACHE_ADMIN_TOKEN');
      expect(message).not.toContain(validEnv.CACHE_ADMIN_TOKEN);
    }
  });

  it('AC-012: aplica los defaults del cliente de cache-service', () => {
    const config = loadConfig(validEnv);
    expect(config.CACHE_GRPC_ADDRESS).toBe('127.0.0.1:50052');
    expect(config.CACHE_GRPC_TIMEOUT_MS).toBe(2000);
  });

  it('AC-012: coacciona CACHE_GRPC_TIMEOUT_MS y rechaza un CACHE_GRPC_ADDRESS inválido', () => {
    expect(loadConfig({ ...validEnv, CACHE_GRPC_TIMEOUT_MS: '500' }).CACHE_GRPC_TIMEOUT_MS).toBe(
      500,
    );
    expect(() => loadConfig({ ...validEnv, CACHE_GRPC_ADDRESS: 'sin-puerto' })).toThrowError(
      /CACHE_GRPC_ADDRESS/,
    );
  });

  it('AC-009: aplica el default de GRPC_PORT y coacciona el override', () => {
    expect(loadConfig(validEnv).GRPC_PORT).toBe(50_051);
    expect(loadConfig({ ...validEnv, GRPC_PORT: '50099' }).GRPC_PORT).toBe(50_099);
  });

  it('AC-009: rechaza un GRPC_PORT inválido y nombra la variable', () => {
    expect(() => loadConfig({ ...validEnv, GRPC_PORT: '0' })).toThrowError(/GRPC_PORT/);
    expect(() => loadConfig({ ...validEnv, GRPC_PORT: 'no-numero' })).toThrowError(/GRPC_PORT/);
  });

  it('AC-008: aplica los defaults de endurecimiento HTTP', () => {
    const config = loadConfig(validEnv);
    expect(config.HTTP_BODY_LIMIT_BYTES).toBe(65_536);
    expect(config.HTTP_REQUEST_TIMEOUT_MS).toBe(30_000);
    expect(config.HTTP_CONNECTION_TIMEOUT_MS).toBe(60_000);
    expect(config.HTTP_KEEPALIVE_TIMEOUT_MS).toBe(72_000);
    expect(config.HTTP_MAX_PARAM_LENGTH).toBe(100);
    expect(config.HTTP_TRUST_PROXY).toBe(true);
  });

  it('AC-008: coacciona los overrides y HTTP_TRUST_PROXY=false', () => {
    const config = loadConfig({
      ...validEnv,
      HTTP_BODY_LIMIT_BYTES: '1024',
      HTTP_TRUST_PROXY: 'false',
    });
    expect(config.HTTP_BODY_LIMIT_BYTES).toBe(1024);
    expect(config.HTTP_TRUST_PROXY).toBe(false);
  });

  it('AC-008: rechaza un límite HTTP inválido y nombra la variable sin exponer el valor', () => {
    expect(() => loadConfig({ ...validEnv, HTTP_BODY_LIMIT_BYTES: '0' })).toThrowError(
      /HTTP_BODY_LIMIT_BYTES/,
    );
    expect(() => loadConfig({ ...validEnv, HTTP_REQUEST_TIMEOUT_MS: '0' })).toThrowError(
      /HTTP_REQUEST_TIMEOUT_MS/,
    );
    expect(() => loadConfig({ ...validEnv, HTTP_TRUST_PROXY: 'quizas' })).toThrowError(
      /HTTP_TRUST_PROXY/,
    );

    const valorInvalido = 'un-valor-invalido-que-no-debe-filtrarse';
    try {
      loadConfig({ ...validEnv, HTTP_REQUEST_TIMEOUT_MS: valorInvalido });
    } catch (error) {
      expect((error as Error).message).not.toContain(valorInvalido);
    }
  });
});

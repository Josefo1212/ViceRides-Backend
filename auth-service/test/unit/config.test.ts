import { describe, expect, it } from 'vitest';
import { ConfigError, loadConfig } from '../../src/config/env.js';

const validEnv = { DATABASE_URL: 'postgresql://user:pass@host/db?sslmode=require' };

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
});

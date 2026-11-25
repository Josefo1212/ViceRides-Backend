import type { Db } from 'mongodb';
import { describe, expect, it, vi } from 'vitest';
import type { Config } from '../../src/config/env.js';
import type { Database } from '../../src/database/Database.js';
import type { CacheClient } from '../../src/grpc/CacheClient.js';
import type { AuthClient } from '../../src/grpc/AuthClient.js';
import type { Logger } from '../../src/lib/logger.js';
import type { Security } from '../../src/security/Security.js';
import type { JwtVerifier } from '../../src/services/JwtVerifier.js';
import { startServer, type BootstrapDeps } from '../../src/index.js';

const config = {
  HOST: '0.0.0.0',
  PORT: 3003,
  JWT_ISSUER: 'viceRides-auth',
  JWT_AUDIENCE: 'viceRides',
} as Config;

const verifier: JwtVerifier = {
  verify: vi.fn(async () => {
    throw new Error('no usado');
  }),
  refresh: vi.fn(async () => undefined),
  ready: true,
};

const makeDeps = (options: { jwksFalla?: boolean; mongoFalla?: boolean } = {}) => {
  const order: string[] = [];
  const db = {
    connect: vi.fn(async () => {
      if (options.mongoFalla === true) throw new Error('Atlas caído');
      order.push('db.connect');
    }),
    ping: vi.fn(async () => {
      order.push('db.ping');
    }),
    db: vi.fn(() => {
      order.push('db.db');
      return { collection: vi.fn() } as unknown as Db;
    }),
    close: vi.fn(async () => {
      order.push('db.close');
    }),
  } as unknown as Database;
  const auth: AuthClient = {
    getJwks: vi.fn(async () => {
      if (options.jwksFalla === true) throw new Error('auth-service sin JWKS');
      order.push('auth.getJwks');
      return { jwksJson: '{"keys":[]}' };
    }),
    getUserContext: vi.fn(async () => {
      throw new Error('no cableado en 020');
    }),
    close: vi.fn(() => {
      order.push('auth.close');
    }),
  };
  const cache: CacheClient = {
    resolveAndAuthorize: vi.fn(async () => {
      throw new Error('no usado en el arranque');
    }),
    close: vi.fn(() => {
      order.push('cache.close');
    }),
  };
  const security: Security = {
    refreshBo: vi.fn(() => {
      order.push('security.refreshBo');
    }),
    executeMethod: vi.fn(async () => undefined),
    boMap: new Map(),
    claseCache: new Map(),
  };
  const app = {
    listen: vi.fn(async () => {
      order.push('app.listen');
    }),
    close: vi.fn(async () => {
      order.push('app.close');
    }),
  };
  const exit = vi.fn((_code: number) => undefined);
  const buildApp = vi.fn((appOptions: { readiness: { ready: boolean } }) => {
    order.push('buildApp');
    expect(appOptions.readiness.ready).toBe(false);
    return app;
  });
  const deps: BootstrapDeps = {
    config,
    db,
    logger: { error: vi.fn(), info: vi.fn() } as unknown as Logger,
    auth,
    cache,
    security,
    buildApp: buildApp as unknown as BootstrapDeps['buildApp'],
    ensureIndexes: vi.fn(async () => {
      order.push('ensureIndexes');
    }),
    createVerifier: vi.fn(async () => {
      order.push('createVerifier');
      return verifier;
    }),
    exit,
  };
  return { deps, order, db, auth, cache, app, security, buildApp, exit };
};

describe('arranque fail-fast y apagado ordenado (T-014 / FR-013 / AC-003 / AC-004 / AC-015)', () => {
  it('respeta el orden: config → mongo → JWKS → BO → app → listen', async () => {
    const { deps, order } = makeDeps();

    const running = await startServer(deps);

    expect(order).toEqual([
      'db.connect',
      'db.ping',
      'db.db',
      'ensureIndexes',
      'auth.getJwks',
      'createVerifier',
      'security.refreshBo',
      'buildApp',
      'app.listen',
    ]);
    expect(running.readiness.ready).toBe(true);
  });

  it('falla rápido sin JWKS: no escucha y cierra MongoDB', async () => {
    const { deps, order, app } = makeDeps({ jwksFalla: true });

    await expect(startServer(deps)).rejects.toThrow('auth-service sin JWKS');

    expect(order).not.toContain('createVerifier');
    expect(order).not.toContain('app.listen');
    expect(app.listen).not.toHaveBeenCalled();
    expect(order).toContain('db.close');
  });

  it('falla rápido sin MongoDB: no pide JWKS ni escucha', async () => {
    const { deps, order, auth } = makeDeps({ mongoFalla: true });

    await expect(startServer(deps)).rejects.toThrow('Atlas caído');

    expect(order).toEqual(['db.close']);
    expect(auth.getJwks).not.toHaveBeenCalled();
  });

  it('cierra HTTP → canales gRPC → Mongo una sola vez ante SIGTERM o SIGINT', async () => {
    const { deps, order, exit } = makeDeps();
    const running = await startServer(deps);
    order.length = 0;

    await running.onSignal('SIGTERM');
    await running.onSignal('SIGINT');
    await running.close();

    expect(order).toEqual(['app.close', 'auth.close', 'cache.close', 'db.close']);
    expect(exit).toHaveBeenCalledTimes(1);
    expect(exit).toHaveBeenCalledWith(0);
  });

  it('el cierre es idempotente aunque falle el cierre HTTP', async () => {
    const { deps, order, app, exit } = makeDeps();
    const running = await startServer(deps);
    app.close.mockImplementation(async () => {
      order.push('app.close');
      throw new Error('fallo al cerrar HTTP');
    });
    order.length = 0;

    await expect(running.onSignal('SIGTERM')).rejects.toThrow('fallo al cerrar HTTP');
    await running.close();

    expect(order.filter((paso) => paso === 'app.close')).toHaveLength(1);
    expect(exit).not.toHaveBeenCalled();
  });
});

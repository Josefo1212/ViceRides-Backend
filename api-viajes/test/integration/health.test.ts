import { spawn, type ChildProcess } from 'node:child_process';
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../../src/app.js';
import { loadConfig } from '../../src/config/env.js';
import { Database } from '../../src/database/Database.js';
import { createLogger } from '../../src/lib/logger.js';
import { createJwtVerifier, type JwtVerifier } from '../../src/services/JwtVerifier.js';
import { createFakeAuthClient, startAuthDouble, type AuthDouble } from '../support/auth.js';
import { createFakeCacheClient } from '../support/cache.js';

const SERVICE_ROOT = fileURLToPath(new URL('../..', import.meta.url));

/** Puerto TCP libre en `127.0.0.1` (para el proceso real de apagado). */
const freePort = (): Promise<number> =>
  new Promise((resolve, reject) => {
    const server = createServer();
    server.unref();
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      if (address === null || typeof address === 'string') {
        reject(new Error('sin puerto asignado'));
        return;
      }
      const { port } = address;
      server.close(() => resolve(port));
    });
  });

/**
 * AC-016: `/healthz` (vivo) y `/readyz` (dependencias listas) sin
 * autenticación (Art. 7.2). `/readyz` solo responde `ready` si la BD responde
 * **y** el JWKS está cargado; en otro caso `503`.
 */
describe('health/readyz (integración)', () => {
  let db: Database;
  let authDouble: AuthDouble;
  let jwtVerifier: JwtVerifier;

  const logger = () => createLogger({ level: 'silent', serviceName: 'api-viajes-test' });

  beforeAll(async () => {
    db = new Database(loadConfig());
    authDouble = await startAuthDouble();
    jwtVerifier = createJwtVerifier({
      auth: createFakeAuthClient(authDouble.jwksJson),
      alg: 'EdDSA',
      issuer: 'viceRides-auth',
      audience: 'viceRides',
    });
    await jwtVerifier.load();
  });

  afterAll(async () => {
    await db.close();
    await authDouble.stop();
  });

  it('AC-016: /healthz responde 200 sin autenticación', async () => {
    const app = buildApp({
      config: loadConfig(),
      db,
      logger: logger(),
      cache: createFakeCacheClient(),
      jwtVerifier,
    });
    try {
      const response = await app.inject({ method: 'GET', url: '/healthz' });
      expect(response.statusCode).toBe(200);
      expect(response.json()).toEqual({ status: 'ok' });
    } finally {
      await app.close();
    }
  });

  it('AC-016: /readyz responde 200 si la BD responde y el JWKS está cargado', async () => {
    const app = buildApp({
      config: loadConfig(),
      db,
      logger: logger(),
      cache: createFakeCacheClient(),
      jwtVerifier,
    });
    try {
      const response = await app.inject({ method: 'GET', url: '/readyz' });
      expect(response.statusCode).toBe(200);
      expect(response.json()).toEqual({ status: 'ready' });
    } finally {
      await app.close();
    }
  });

  it('AC-016: /readyz responde 503 si el JWKS no está cargado', async () => {
    const sinJwks = createJwtVerifier({
      auth: createFakeAuthClient(),
      alg: 'EdDSA',
      issuer: 'viceRides-auth',
      audience: 'viceRides',
    });
    expect(sinJwks.ready).toBe(false);
    const app = buildApp({
      config: loadConfig(),
      db,
      logger: logger(),
      cache: createFakeCacheClient(),
      jwtVerifier: sinJwks,
    });
    try {
      const response = await app.inject({ method: 'GET', url: '/readyz' });
      expect(response.statusCode).toBe(503);
      expect(response.json().code).toBe('SERVICE_UNAVAILABLE');
    } finally {
      await app.close();
    }
  });

  it('AC-016: /readyz responde 503 si la BD no responde', async () => {
    const dbCaida = { ping: async (): Promise<boolean> => false } as unknown as Database;
    const app = buildApp({
      config: loadConfig(),
      db: dbCaida,
      logger: logger(),
      cache: createFakeCacheClient(),
      jwtVerifier,
    });
    try {
      const response = await app.inject({ method: 'GET', url: '/readyz' });
      expect(response.statusCode).toBe(503);
      expect(response.json().code).toBe('SERVICE_UNAVAILABLE');
    } finally {
      await app.close();
    }
  });

  it('AC-016: una ruta inexistente responde 404 problem+json', async () => {
    const app = buildApp({
      config: loadConfig(),
      db,
      logger: logger(),
      cache: createFakeCacheClient(),
      jwtVerifier,
    });
    try {
      const response = await app.inject({ method: 'GET', url: '/no-existe' });
      expect(response.statusCode).toBe(404);
      expect(response.headers['content-type']).toContain('application/problem+json');
    } finally {
      await app.close();
    }
  });
});

/**
 * AC-018: el proceso real arranca, sirve `/healthz` y, al recibir `SIGTERM`,
 * cierra HTTP, los canales gRPC y el pool, y termina con código 0 (Art. 7.5).
 * El JWKS se sirve desde un doble gRPC en proceso (fail-fast del arranque, Q3).
 */
describe('apagado ordenado (AC-018)', () => {
  let authDouble: AuthDouble;

  beforeAll(async () => {
    authDouble = await startAuthDouble();
  });

  afterAll(async () => {
    await authDouble.stop();
  });

  /** Espera hasta que el servicio responda en `url` (o falla por timeout). */
  const waitFor = async (url: string, timeoutMs = 30_000): Promise<Response> => {
    const deadline = Date.now() + timeoutMs;
    let lastError: unknown;
    while (Date.now() < deadline) {
      try {
        return await fetch(url);
      } catch (error) {
        lastError = error;
        await new Promise((resolve) => setTimeout(resolve, 200));
      }
    }
    throw lastError instanceof Error ? lastError : new Error('timeout esperando el servicio');
  };

  /** Arranca `src/index.ts` como proceso real con el entorno indicado. */
  const startService = (env: Record<string, string>): ChildProcess =>
    spawn(process.execPath, ['--import', 'tsx', 'src/index.ts'], {
      cwd: SERVICE_ROOT,
      env: { ...process.env, ...env },
      stdio: ['ignore', 'ignore', 'ignore'],
    });

  it('SIGTERM cierra HTTP, gRPC y el pool con código 0', async () => {
    const port = await freePort();
    const child = startService({
      NODE_ENV: 'test',
      HOST: '127.0.0.1',
      PORT: String(port),
      LOG_LEVEL: 'silent',
      AUTH_GRPC_ADDRESS: authDouble.address,
      CACHE_GRPC_ADDRESS: '127.0.0.1:1',
    });
    try {
      const health = await waitFor(`http://127.0.0.1:${port}/healthz`);
      expect(health.status).toBe(200);

      const exited = new Promise<number | null>((resolve) => child.on('close', resolve));
      child.kill('SIGTERM');
      expect(await exited).toBe(0);
    } finally {
      if (child.exitCode === null) child.kill('SIGKILL');
    }
  }, 40_000);
});

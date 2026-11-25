import type { FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadConfig, type Config } from '../../src/config/env.js';
import type { Database } from '../../src/database/Database.js';
import type { CacheClient } from '../../src/grpc/CacheClient.js';
import { Reason, type ResolveAndAuthorizeActionResponse } from '../../src/grpc/proto.js';
import { createLogger } from '../../src/lib/logger.js';
import type { Security } from '../../src/security/Security.js';
import type { JwtVerifier } from '../../src/services/JwtVerifier.js';
import { buildApp, type AppOptions } from '../../src/app.js';
import type { Readiness } from '../../src/routes/health.js';

const config: Config = loadConfig({
  JWT_ISSUER: 'viceRides-auth',
  JWT_AUDIENCE: 'viceRides',
  MONGODB_URI: 'mongodb://127.0.0.1:27017',
});

const claims = {
  sub: 'user-1',
  email: 'ana@example.com',
  perfiles: [2],
  jti: 'jti-1',
  iat: 1_700_000_000,
  exp: 1_700_000_300,
  iss: 'viceRides-auth',
  aud: 'viceRides',
};

const response = (
  reason: Reason,
  _accion = 'GET_DELIVERY_CONTEXT',
): ResolveAndAuthorizeActionResponse => ({
  allowed: reason === Reason.OK,
  subsistema: reason === Reason.OK ? 'Delivery' : '',
  clase: reason === Reason.OK ? 'Contexto' : '',
  metodo: reason === Reason.OK ? 'miContexto' : '',
  reason,
});

const apps: FastifyInstance[] = [];

const makeApp = (overrides: Partial<AppOptions> = {}) => {
  const security: Security = {
    refreshBo: vi.fn(),
    executeMethod: vi.fn(async () => ({ userId: 'user-1', perfiles: [2], requestId: 'req-1' })),
    boMap: new Map([['Delivery_Contexto', '/bo/Delivery/Contexto.ts']]),
    claseCache: new Map(),
  };
  const cache: CacheClient = {
    resolveAndAuthorize: vi.fn(async () => response(Reason.OK)),
    close: vi.fn(),
  };
  const jwtVerifier: JwtVerifier = {
    verify: vi.fn(async () => claims),
    refresh: vi.fn(async () => undefined),
    ready: true,
  };
  const options: AppOptions = {
    config,
    db: {} as Database,
    logger: createLogger({ level: 'silent', serviceName: 'api-delivery' }),
    security,
    cache,
    jwtVerifier,
    readiness: { ready: true },
    ...overrides,
  };
  const app = buildApp(options);
  apps.push(app);
  return { app, security, cache, jwtVerifier, readiness: options.readiness as Readiness };
};

const post = (app: FastifyInstance, body: unknown, token = 'token-valido') =>
  app.inject({
    method: 'POST',
    url: '/execute',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    payload: JSON.stringify(body),
  });

afterEach(async () => {
  for (const app of apps.splice(0)) await app.close();
});

describe('POST /execute y healthchecks (T-013 / FR-009 / FR-012 / AC-005…AC-011)', () => {
  it('ejecuta el BO con el descriptor del caché y responde { ok, data }', async () => {
    const { app, security, cache } = makeApp();

    const res = await post(app, { action: 'GET_DELIVERY_CONTEXT', params: {} });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      ok: true,
      data: { userId: 'user-1', perfiles: [2], requestId: expect.any(String) },
    });
    expect(cache.resolveAndAuthorize).toHaveBeenCalledWith(
      {
        jti: 'jti-1',
        userId: 'user-1',
        iat: 1_700_000_000,
        perfilIds: [2],
        action: 'GET_DELIVERY_CONTEXT',
      },
      expect.any(String),
    );
    expect(security.executeMethod).toHaveBeenCalledWith(
      { subsistema: 'Delivery', clase: 'Contexto', metodo: 'miContexto' },
      {},
      {
        usuarioId: 'user-1',
        email: 'ana@example.com',
        perfiles: [2],
        requestId: expect.any(String),
      },
    );
  });

  it('acepta o genera x-request-id y no exige Idempotency-Key (Q7)', async () => {
    const { app } = makeApp();
    const res = await app.inject({
      method: 'POST',
      url: '/execute',
      headers: {
        authorization: 'Bearer token-valido',
        'content-type': 'application/json',
        'x-request-id': 'req-cliente',
      },
      payload: JSON.stringify({ action: 'GET_DELIVERY_CONTEXT', params: {} }),
    });

    expect(res.statusCode).toBe(200);
    expect(res.json().data.requestId).toBe('req-1');
    expect(res.headers['x-request-id']).toBeUndefined();
  });

  it.each([
    ['sin token', undefined, 401, 'AUTH_TOKEN_INVALID'],
    ['token inválido', 'token-invalido', 401, 'AUTH_TOKEN_INVALID'],
  ])('devuelve problem+json para %s', async (_caso, token, status, code) => {
    const { app, jwtVerifier } = makeApp();
    jwtVerifier.verify = vi.fn(async () => {
      throw new Error('firma inválida');
    });
    const res =
      token === undefined
        ? await app.inject({
            method: 'POST',
            url: '/execute',
            payload: { action: 'GET_DELIVERY_CONTEXT', params: {} },
          })
        : await post(app, { action: 'GET_DELIVERY_CONTEXT', params: {} }, token);

    expect(res.statusCode).toBe(status);
    expect(res.headers['content-type']).toContain('application/problem+json');
    expect(res.json()).toMatchObject({ status, code, type: 'about:blank' });
  });

  it.each([
    [Reason.REVOKED, 401, 'AUTH_TOKEN_INVALID'],
    [Reason.FORBIDDEN, 403, 'FORBIDDEN'],
    [Reason.UNKNOWN_ACTION, 403, 'FORBIDDEN'],
  ])('mapea reason %s sin ejecutar el BO', async (reason, status, code) => {
    const { app, cache, security } = makeApp();
    cache.resolveAndAuthorize = vi.fn(async () => response(reason));

    const res = await post(app, { action: 'GET_DELIVERY_CONTEXT', params: {} });

    expect(res.statusCode).toBe(status);
    expect(res.json()).toMatchObject({ status, code });
    expect(security.executeMethod).not.toHaveBeenCalled();
  });

  it('falla cerrado con 503 si cache-service no responde', async () => {
    const { app, cache, security } = makeApp();
    cache.resolveAndAuthorize = vi.fn(async () => {
      throw new Error('sin conexión');
    });

    const res = await post(app, { action: 'GET_DELIVERY_CONTEXT', params: {} });

    expect(res.statusCode).toBe(503);
    expect(res.json()).toMatchObject({ code: 'CACHE_UNAVAILABLE' });
    expect(security.executeMethod).not.toHaveBeenCalled();
  });

  it('rechaza params con campos extra (400) y actions sin esquema (500)', async () => {
    const { app, cache, security } = makeApp();
    cache.resolveAndAuthorize = vi.fn(async () => response(Reason.OK, 'NO_EXISTE'));

    const extra = await post(app, { action: 'GET_DELIVERY_CONTEXT', params: { inyectado: 1 } });
    expect(extra.statusCode).toBe(400);
    expect(extra.json()).toMatchObject({ code: 'VALIDATION_ERROR' });

    const sinEsquema = await post(app, { action: 'NO_EXISTE', params: {} });
    expect(sinEsquema.statusCode).toBe(500);
    expect(sinEsquema.json()).toMatchObject({ code: 'INTERNAL_ERROR' });
    expect(sinEsquema.json().detail).toBeUndefined();
    expect(security.executeMethod).not.toHaveBeenCalled();
  });

  it('no filtra errores internos del BO ni details en 500', async () => {
    const { app, security } = makeApp();
    security.executeMethod = vi.fn(async () => {
      throw new Error('secreto mongodb://interno');
    });

    const res = await post(app, { action: 'GET_DELIVERY_CONTEXT', params: {} });

    expect(res.statusCode).toBe(500);
    expect(res.json()).toMatchObject({ status: 500, code: 'INTERNAL_ERROR' });
    expect(JSON.stringify(res.json())).not.toContain('secreto');
  });

  it('propaga errores de dominio del BO con su HTTP y code', async () => {
    const { app, security } = makeApp();
    security.executeMethod = vi.fn(async () => {
      const { ErrorNegocio } = await import('../../src/errors/ErrorNegocio.js');
      throw ErrorNegocio.forbidden('BO denegó');
    });

    const res = await post(app, { action: 'GET_DELIVERY_CONTEXT', params: {} });

    expect(res.statusCode).toBe(403);
    expect(res.json()).toMatchObject({ code: 'FORBIDDEN', detail: 'BO denegó' });
  });

  it('/healthz siempre responde; /readyz solo cuando mongo/índices/JWKS están listos', async () => {
    const { app, readiness } = makeApp({ readiness: { ready: false } });

    const health = await app.inject({ method: 'GET', url: '/healthz' });
    expect(health.statusCode).toBe(200);
    expect(health.json()).toEqual({ status: 'ok' });

    const noReady = await app.inject({ method: 'GET', url: '/readyz' });
    expect(noReady.statusCode).toBe(503);
    expect(noReady.json()).toMatchObject({ code: 'SERVICE_NOT_READY' });

    readiness.ready = true;
    const ready = await app.inject({ method: 'GET', url: '/readyz' });
    expect(ready.statusCode).toBe(200);
    expect(ready.json()).toEqual({ status: 'ready' });
  });

  it('expone solo HTTP (sin WebSocket, sin gateway ni /api/delivery/)', async () => {
    const { app } = makeApp();
    await app.ready();
    expect(config.PORT).toBe(3003);
    expect(app.hasRoute({ method: 'GET', url: '/healthz' })).toBe(true);
    expect(app.hasRoute({ method: 'POST', url: '/execute' })).toBe(true);
    expect(app.hasRoute({ method: 'POST', url: '/api/delivery/execute' })).toBe(false);
    const ws = await app.inject({ method: 'GET', url: '/ws' });
    expect(ws.statusCode).toBe(404);
  });
});

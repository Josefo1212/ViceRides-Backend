import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../../src/app.js';
import { loadConfig } from '../../src/config/env.js';
import { Database } from '../../src/database/Database.js';
import { ErrorNegocio } from '../../src/errors/ErrorNegocio.js';
import { createAuthClient, type AuthClient } from '../../src/grpc/AuthClient.js';
import { createCacheClient, type CacheClient } from '../../src/grpc/CacheClient.js';
import { Reason } from '../../src/grpc/proto.js';
import type { UserContext } from '../../src/lib/context.js';
import { createLogger } from '../../src/lib/logger.js';
import { createJwtVerifier, type JwtVerifier } from '../../src/services/JwtVerifier.js';
import { startAuthDouble, type AuthDouble } from '../support/auth.js';
import {
  createFakeCacheClient,
  permissionKey,
  startCacheDouble,
  type CacheDouble,
} from '../support/cache.js';

const USER_ID = '11111111-1111-1111-1111-111111111111';
const EMAIL = 'ana@example.com';
const ACTION_SIN_ESQUEMA = 'TEMP_NO_SCHEMA';

const PERFILES = [
  'Pasajero',
  'ClienteDelivery',
  'Conductor',
  'Repartidor',
  'Comercio',
  'OperadorFlota',
  'Soporte',
  'Auditor',
  'Superusuario',
] as const;

/**
 * Integración del camino de ejecución (`POST /execute`) contra la BD de
 * desarrollo (Neon, ADR-0001) y **dobles gRPC reales en proceso** (NFR-005):
 * `auth-service` sirve el JWKS y `cache-service` resuelve/autoriza la `action`.
 * El BO `Trips.Contexto.miContexto` no toca la BD (`010` no tiene SQL propio).
 */
describe('POST /execute (integración)', () => {
  let db: Database;
  let authDouble: AuthDouble;
  let cacheDouble: CacheDouble;
  let auth: AuthClient;
  let cache: CacheClient;
  let jwtVerifier: JwtVerifier;
  let app: ReturnType<typeof buildApp>;
  let perfilIds: number[];

  const logger = (): ReturnType<typeof createLogger> =>
    createLogger({ level: 'silent', serviceName: 'api-viajes-test' });

  const buildTestApp = (
    cacheClient: CacheClient,
    verifier: JwtVerifier = jwtVerifier,
  ): ReturnType<typeof buildApp> => {
    const built = buildApp({
      config: loadConfig(),
      db,
      logger: logger(),
      cache: cacheClient,
      auth,
      jwtVerifier: verifier,
    });
    built.security.refreshBo();
    return built;
  };

  beforeAll(async () => {
    const config = loadConfig();
    db = new Database(config);

    const perfiles = await db.query<{ id: number }>(
      `SELECT id FROM perfil WHERE nombre_perfil = ANY($1::text[])`,
      [[...PERFILES]],
    );
    perfilIds = perfiles.rows.map((fila) => fila.id).sort((a, b) => a - b);

    authDouble = await startAuthDouble();
    cacheDouble = await startCacheDouble({
      actions: new Map([
        ['GET_MY_CONTEXT', { subsistema: 'Trips', clase: 'Contexto', metodo: 'miContexto' }],
        [ACTION_SIN_ESQUEMA, { subsistema: 'Trips', clase: 'Contexto', metodo: 'miContexto' }],
      ]),
      permissions: new Set([
        ...perfilIds.map((id) => permissionKey('Trips', 'Contexto', 'miContexto', id)),
      ]),
    });

    auth = createAuthClient({ address: authDouble.address, timeoutMs: 2_000 });
    cache = createCacheClient({ address: cacheDouble.address, timeoutMs: 2_000 });
    jwtVerifier = createJwtVerifier({
      auth,
      alg: config.JWT_ALG,
      issuer: config.JWT_ISSUER,
      audience: config.JWT_AUDIENCE,
    });
    await jwtVerifier.load();

    app = buildTestApp(cache);
  });

  afterAll(async () => {
    await app.close();
    cache.close();
    auth.close();
    await cacheDouble.stop();
    await authDouble.stop();
    await db.close();
  });

  const token = (overrides: Parameters<AuthDouble['signAccess']>[0] = { sub: USER_ID }) =>
    authDouble.signAccess({ email: EMAIL, perfiles: perfilIds, ...overrides });

  const ejecutar = (
    accessToken: string | undefined,
    payload: unknown,
    headers: Record<string, string> = {},
  ) =>
    app.inject({
      method: 'POST',
      url: '/execute',
      headers:
        accessToken === undefined
          ? headers
          : { ...headers, authorization: `Bearer ${accessToken}` },
      payload,
    });

  it('AC-003: sin Authorization responde 401 y el BO no se ejecuta', async () => {
    let ejecuciones = 0;
    const original = app.security.executeMethod;
    app.security.executeMethod = async (...args) => {
      ejecuciones += 1;
      return original(...args);
    };
    try {
      const response = await ejecutar(undefined, { action: 'GET_MY_CONTEXT', params: {} });
      expect(response.statusCode).toBe(401);
      expect(response.json().code).toBe('AUTH_TOKEN_INVALID');
    } finally {
      app.security.executeMethod = original;
    }
    expect(ejecuciones).toBe(0);
  });

  it('AC-004: token mal formado o expirado responde 401', async () => {
    const malFormado = await ejecutar('no-es-un-jwt', { action: 'GET_MY_CONTEXT', params: {} });
    expect(malFormado.statusCode).toBe(401);
    expect(malFormado.json().code).toBe('AUTH_TOKEN_INVALID');

    const expirado = await ejecutar(await token({ sub: USER_ID, expiresIn: '-10s' }), {
      action: 'GET_MY_CONTEXT',
      params: {},
    });
    expect(expirado.statusCode).toBe(401);
    expect(expirado.json().code).toBe('AUTH_TOKEN_INVALID');
  });

  it('AC-005: token de otra clave o con iss/aud distintos responde 401', async () => {
    const otro = await startAuthDouble();
    try {
      const otraClave = await ejecutar(
        await otro.signAccess({ sub: USER_ID, perfiles: perfilIds }),
        {
          action: 'GET_MY_CONTEXT',
          params: {},
        },
      );
      expect(otraClave.statusCode).toBe(401);
    } finally {
      await otro.stop();
    }

    const malIss = await ejecutar(await token({ sub: USER_ID, issuer: 'otro' }), {
      action: 'GET_MY_CONTEXT',
      params: {},
    });
    const malAud = await ejecutar(await token({ sub: USER_ID, audience: 'otra' }), {
      action: 'GET_MY_CONTEXT',
      params: {},
    });
    expect(malIss.statusCode).toBe(401);
    expect(malAud.statusCode).toBe(401);
  });

  it('AC-007: action desconocida o sin permiso responde 403 y el BO no corre', async () => {
    let ejecuciones = 0;
    const original = app.security.executeMethod;
    app.security.executeMethod = async (...args) => {
      ejecuciones += 1;
      return original(...args);
    };
    try {
      const desconocida = await ejecutar(await token(), { action: 'NO_EXISTE', params: {} });
      expect(desconocida.statusCode).toBe(403);
      expect(desconocida.json().code).toBe('FORBIDDEN');

      // Token con un perfil que no tiene el permiso de la action.
      const sinPermiso = await ejecutar(await token({ sub: USER_ID, perfiles: [999_999] }), {
        action: 'GET_MY_CONTEXT',
        params: {},
      });
      expect(sinPermiso.statusCode).toBe(403);
      expect(sinPermiso.json().code).toBe('FORBIDDEN');
    } finally {
      app.security.executeMethod = original;
    }
    expect(ejecuciones).toBe(0);
  });

  it('AC-009: params inválidos o falta de action responden 400', async () => {
    const tokenValido = await token();
    const paramsInvalidos = await ejecutar(tokenValido, {
      action: 'GET_MY_CONTEXT',
      params: { inesperado: true },
    });
    expect(paramsInvalidos.statusCode).toBe(400);
    expect(paramsInvalidos.json().code).toBe('VALIDATION_ERROR');

    const sinAction = await ejecutar(tokenValido, { params: {} });
    expect(sinAction.statusCode).toBe(400);
    expect(sinAction.json().code).toBe('VALIDATION_ERROR');
  });

  it('AC-010: una action autorizada sin esquema Zod no se ejecuta (500)', async () => {
    let ejecuciones = 0;
    const original = app.security.executeMethod;
    app.security.executeMethod = async (...args) => {
      ejecuciones += 1;
      return original(...args);
    };
    try {
      const response = await ejecutar(await token(), { action: ACTION_SIN_ESQUEMA, params: {} });
      expect(response.statusCode).toBe(500);
      expect(response.json().code).toBe('INTERNAL_ERROR');
      expect(response.json().detail).toBeUndefined();
    } finally {
      app.security.executeMethod = original;
    }
    expect(ejecuciones).toBe(0);
  });

  it('AC-012/AC-008: GET_MY_CONTEXT responde 200 con el descriptor del response', async () => {
    const accessToken = await token();
    const response = await ejecutar(accessToken, { action: 'GET_MY_CONTEXT', params: {} });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      ok: true,
      data: { userId: USER_ID, email: EMAIL, profiles: perfilIds },
    });

    // El descriptor proviene del response de cache-service (nunca de la entrada).
    const original = app.security.executeMethod;
    let descriptor: unknown;
    app.security.executeMethod = async (recibido, params, userContext) => {
      descriptor = recibido;
      return original(recibido, params, userContext);
    };
    try {
      await ejecutar(accessToken, { action: 'GET_MY_CONTEXT', params: {} });
    } finally {
      app.security.executeMethod = original;
    }
    expect(descriptor).toEqual({ subsistema: 'Trips', clase: 'Contexto', metodo: 'miContexto' });

    // La llamada gRPC viaja con { jti, userId, iat, perfilIds, action }.
    const llamada = cacheDouble.resolveCalls.at(-1);
    expect(llamada).toMatchObject({ userId: USER_ID, action: 'GET_MY_CONTEXT' });
    expect(llamada?.perfilIds).toEqual(perfilIds);
    expect(typeof llamada?.jti).toBe('string');
    expect(typeof llamada?.iat).toBe('number');
  });

  it('AC-013: reason = REVOKED responde 401 AUTH_TOKEN_INVALID', async () => {
    const fake = createFakeCacheClient();
    fake.setResolve({
      allowed: false,
      subsistema: '',
      clase: '',
      metodo: '',
      reason: Reason.REVOKED,
    });
    const appRevocado = buildTestApp(fake);
    try {
      const response = await appRevocado.inject({
        method: 'POST',
        url: '/execute',
        headers: { authorization: `Bearer ${await token()}` },
        payload: { action: 'GET_MY_CONTEXT', params: {} },
      });
      expect(response.statusCode).toBe(401);
      expect(response.json().code).toBe('AUTH_TOKEN_INVALID');
    } finally {
      await appRevocado.close();
      fake.close();
    }
  });

  it('AC-011: cache-service caído responde 503 y el BO no se ejecuta', async () => {
    const muerto = await startCacheDouble();
    const cacheMuerto = createCacheClient({ address: muerto.address, timeoutMs: 500 });
    await muerto.stop();

    const appCaida = buildTestApp(cacheMuerto);
    let ejecuciones = 0;
    const original = appCaida.security.executeMethod;
    appCaida.security.executeMethod = async (...args) => {
      ejecuciones += 1;
      return original(...args);
    };
    try {
      const response = await appCaida.inject({
        method: 'POST',
        url: '/execute',
        headers: { authorization: `Bearer ${await token()}` },
        payload: { action: 'GET_MY_CONTEXT', params: {} },
      });
      expect(response.statusCode).toBe(503);
      expect(response.json().code).toBe('SERVICE_UNAVAILABLE');
    } finally {
      appCaida.security.executeMethod = original;
      await appCaida.close();
      cacheMuerto.close();
    }
    expect(ejecuciones).toBe(0);
  });

  it('AC-014: el x-request-id llega al userContext del BO', async () => {
    const original = app.security.executeMethod;
    let capturado: UserContext | undefined;
    app.security.executeMethod = async (descriptor, params, userContext) => {
      capturado = userContext;
      return original(descriptor, params, userContext);
    };
    try {
      const response = await ejecutar(
        await token(),
        { action: 'GET_MY_CONTEXT', params: {} },
        { 'x-request-id': 'req-fijo-123' },
      );
      expect(response.statusCode).toBe(200);
    } finally {
      app.security.executeMethod = original;
    }
    expect(capturado?.requestId).toBe('req-fijo-123');
  });

  it('AC-015: ErrorNegocio → problem+json; error no controlado → 500 sin detalle', async () => {
    const tokenValido = await token();
    const original = app.security.executeMethod;
    try {
      app.security.executeMethod = async () => {
        throw ErrorNegocio.conflict('viaje en conflicto');
      };
      const controlado = await ejecutar(tokenValido, { action: 'GET_MY_CONTEXT', params: {} });
      expect(controlado.statusCode).toBe(409);
      expect(controlado.headers['content-type']).toContain('application/problem+json');
      expect(controlado.json().code).toBe('CONFLICT');

      app.security.executeMethod = async () => {
        throw new Error(`boom ${randomUUID()}`);
      };
      const noControlado = await ejecutar(tokenValido, { action: 'GET_MY_CONTEXT', params: {} });
      expect(noControlado.statusCode).toBe(500);
      expect(noControlado.json().code).toBe('INTERNAL_ERROR');
      expect(noControlado.json().detail).toBeUndefined();
    } finally {
      app.security.executeMethod = original;
    }
  });
});

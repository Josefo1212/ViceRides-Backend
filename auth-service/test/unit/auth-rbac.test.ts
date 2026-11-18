import type { FastifyReply, FastifyRequest } from 'fastify';
import { describe, expect, it } from 'vitest';
import { ErrorNegocio } from '../../src/errors/ErrorNegocio.js';
import { Reason, type ResolveAndAuthorizeActionResponse } from '../../src/grpc/proto.js';
import type { AccessClaims, UserContext } from '../../src/lib/context.js';
import type { Logger } from '../../src/lib/logger.js';
import { createAuthRbac } from '../../src/middlewares/authRbac.js';
import type { ActionDescriptor } from '../../src/security/Security.js';
import { createFakeCacheClient, type FakeCacheClient } from '../support/cache.js';

const accessClaims: AccessClaims = { jti: 'jti-1', iat: 1_700_000_000 };
const userContext: UserContext = {
  usuarioId: 'u-1',
  email: 'ana@example.com',
  perfiles: [2, 3],
  requestId: 'req-1',
};

interface FakeRequest {
  body?: unknown;
  accessClaims?: AccessClaims;
  userContext?: UserContext;
  actionDescriptor?: ActionDescriptor;
  readonly id: string;
}

/** Ejecuta el middleware con una request mínima y captura el error y los logs. */
const run = async (
  cache: FakeCacheClient,
  body: unknown,
  overrides: Partial<FakeRequest> = {},
): Promise<{ req: FakeRequest; error?: unknown; logs: unknown[] }> => {
  const logs: unknown[] = [];
  const logger = {
    error: (obj: unknown, msg?: string) => logs.push({ obj, msg }),
  } as unknown as Logger;
  const handler = createAuthRbac({ cache, logger });
  const req: FakeRequest = { body, accessClaims, userContext, id: 'req-1', ...overrides };

  let error: unknown;
  try {
    await handler(req as unknown as FastifyRequest, {} as FastifyReply, () => {});
  } catch (caught) {
    error = caught;
  }
  return { req, error, logs };
};

const codeOf = (error: unknown): string | undefined =>
  error instanceof ErrorNegocio ? error.code : undefined;

const response = (
  reason: Reason,
  location: { subsistema: string; clase: string; metodo: string } = {
    subsistema: '',
    clase: '',
    metodo: '',
  },
): ResolveAndAuthorizeActionResponse => ({
  allowed: reason === Reason.OK,
  subsistema: location.subsistema,
  clase: location.clase,
  metodo: location.metodo,
  reason,
});

describe('middlewares/authRbac (delegación en cache-service)', () => {
  it('AC-003: reason OK fija el descriptor con la ubicación del response, no de la entrada', async () => {
    const cache = createFakeCacheClient();
    cache.setResolve(
      response(Reason.OK, { subsistema: 'Inventario', clase: 'Producto', metodo: 'listar' }),
    );

    const { req, error } = await run(cache, { action: 'ACCION_RARA', params: {} });

    expect(error).toBeUndefined();
    expect(req.actionDescriptor).toEqual({
      action: 'ACCION_RARA',
      subsistema: 'Inventario',
      clase: 'Producto',
      metodo: 'listar',
    });
    expect(cache.resolveCalls).toEqual([
      {
        jti: 'jti-1',
        userId: 'u-1',
        iat: 1_700_000_000,
        perfilIds: [2, 3],
        action: 'ACCION_RARA',
      },
    ]);
  });

  it('AC-004: reason REVOKED → 401 AUTH_TOKEN_INVALID', async () => {
    const cache = createFakeCacheClient();
    cache.setResolve(response(Reason.REVOKED));

    const { req, error } = await run(cache, { action: 'GET_MY_PROFILE' });

    expect(codeOf(error)).toBe('AUTH_TOKEN_INVALID');
    expect((error as ErrorNegocio).status).toBe(401);
    expect(req.actionDescriptor).toBeUndefined();
  });

  it('AC-005: UNKNOWN_ACTION y FORBIDDEN → 403 FORBIDDEN (deny by default)', async () => {
    const desconocida = createFakeCacheClient();
    desconocida.setResolve(response(Reason.UNKNOWN_ACTION));
    expect(codeOf((await run(desconocida, { action: 'NO_EXISTE' })).error)).toBe('FORBIDDEN');

    const sinPermiso = createFakeCacheClient();
    sinPermiso.setResolve(
      response(Reason.FORBIDDEN, { subsistema: 'Security', clase: 'Perfil', metodo: 'miPerfil' }),
    );
    const { error } = await run(sinPermiso, { action: 'GET_MY_PROFILE' });
    expect(codeOf(error)).toBe('FORBIDDEN');
    expect((error as ErrorNegocio).status).toBe(403);
  });

  it('AC-006: cache-service caído → 503 y el BO no se ejecuta (falla cerrado)', async () => {
    const cache = createFakeCacheClient();
    cache.failResolve();

    const { req, error, logs } = await run(cache, { action: 'GET_MY_PROFILE' });

    expect(codeOf(error)).toBe('SERVICE_UNAVAILABLE');
    expect((error as ErrorNegocio).status).toBe(503);
    expect(req.actionDescriptor).toBeUndefined();
    // El fallo se registra una vez y nunca incluye el `jti` ni la credencial.
    expect(logs).toHaveLength(1);
    expect(JSON.stringify(logs)).not.toContain('jti-1');
  });

  it('sin action → 400 VALIDATION_ERROR y no se llama a cache-service', async () => {
    const cache = createFakeCacheClient();

    const { error } = await run(cache, { params: {} });

    expect(codeOf(error)).toBe('VALIDATION_ERROR');
    expect((error as ErrorNegocio).status).toBe(400);
    expect(cache.resolveCalls).toHaveLength(0);
  });

  it('sin accessClaims (pipeline mal compuesto) → 401 AUTH_TOKEN_INVALID', async () => {
    const cache = createFakeCacheClient();

    const { error } = await run(cache, { action: 'GET_MY_PROFILE' }, { accessClaims: undefined });

    expect(codeOf(error)).toBe('AUTH_TOKEN_INVALID');
    expect(cache.resolveCalls).toHaveLength(0);
  });
});

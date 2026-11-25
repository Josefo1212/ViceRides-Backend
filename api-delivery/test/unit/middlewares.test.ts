import type { FastifyReply, FastifyRequest, preHandlerHookHandler } from 'fastify';
import { describe, expect, it, vi } from 'vitest';
import { schemaFor } from '../../src/dtos/actions.js';
import { ErrorNegocio } from '../../src/errors/ErrorNegocio.js';
import type { CacheClient } from '../../src/grpc/CacheClient.js';
import { Reason, type ResolveAndAuthorizeActionResponse } from '../../src/grpc/proto.js';
import type { Logger } from '../../src/lib/logger.js';
import type { JwtVerifier } from '../../src/services/JwtVerifier.js';
import { createAuthRbac } from '../../src/middlewares/authRbac.js';
import { createValidate } from '../../src/middlewares/validate.js';
import { createVerifyJwt } from '../../src/middlewares/verifyJwt.js';

const TOKEN = 'access-token-no-debe-loguearse';
const claims = {
  sub: 'user-1',
  email: 'ana@example.com',
  perfiles: [2, 3],
  jti: 'jti-1',
  iat: 1_700_000_000,
  exp: 1_700_000_300,
  iss: 'viceRides-auth',
  aud: 'viceRides',
};

const fakeVerifier = (invalid = false): JwtVerifier => ({
  verify: vi.fn(async () => {
    if (invalid) throw ErrorNegocio.tokenInvalid();
    return claims;
  }),
  refresh: vi.fn(async () => undefined),
  ready: true,
});

const response = (reason: Reason): ResolveAndAuthorizeActionResponse => ({
  allowed: reason === Reason.OK,
  subsistema: reason === Reason.OK ? 'Delivery' : '',
  clase: reason === Reason.OK ? 'Contexto' : '',
  metodo: reason === Reason.OK ? 'miContexto' : '',
  reason,
});

const fakeCache = (result = response(Reason.OK), falla = false): CacheClient => ({
  resolveAndAuthorize: vi.fn(async () => {
    if (falla) throw new Error('transporte caído');
    return result;
  }),
  close: vi.fn(),
});

const fakeLogger = (): Logger => ({ error: vi.fn() }) as unknown as Logger;

const request = (body?: unknown, authorization?: string): FastifyRequest =>
  ({
    id: 'req-1',
    headers: authorization === undefined ? {} : { authorization },
    body,
  }) as unknown as FastifyRequest;

const reply = (): FastifyReply => ({}) as FastifyReply;

const verifyJwt = (invalid = false): preHandlerHookHandler =>
  createVerifyJwt({ jwtVerifier: fakeVerifier(invalid) });
const authRbac = (cache: CacheClient = fakeCache()): preHandlerHookHandler =>
  createAuthRbac({ cache, logger: fakeLogger() });
const validate = (): preHandlerHookHandler => createValidate({ schemaFor });

const body = { action: 'GET_DELIVERY_CONTEXT', params: {} };

describe('pipeline verifyJwt → authRbac → validate (T-012)', () => {
  it('verifyJwt fija userContext/accessClaims sin guardar el token', async () => {
    const req = request(body, `Bearer ${TOKEN}`);

    await verifyJwt()(req, reply());

    expect(req.userContext).toEqual({
      usuarioId: 'user-1',
      email: 'ana@example.com',
      perfiles: [2, 3],
      requestId: 'req-1',
    });
    expect(req.accessClaims).toEqual({ jti: 'jti-1', iat: 1_700_000_000 });
    // El token vive en la cabecera del request; el pipeline no lo copia a los
    // campos que luego se entregan a BOs o se registran.
    expect(
      JSON.stringify({ userContext: req.userContext, accessClaims: req.accessClaims }),
    ).not.toContain(TOKEN);
  });

  it('verifyJwt rechaza token ausente, mal formado o inválido con 401', async () => {
    await expect(verifyJwt()(request(body), reply())).rejects.toMatchObject({
      code: 'AUTH_TOKEN_INVALID',
      status: 401,
    });
    await expect(verifyJwt()(request(body, 'Basic abc'), reply())).rejects.toMatchObject({
      code: 'AUTH_TOKEN_INVALID',
    });
    await expect(verifyJwt(true)(request(body, `Bearer ${TOKEN}`), reply())).rejects.toMatchObject({
      code: 'AUTH_TOKEN_INVALID',
    });
  });

  it('authRbac fija el descriptor devuelto por el caché, nunca el del cliente', async () => {
    const cache = fakeCache(response(Reason.OK));
    const req = request({ ...body, subsistema: 'Inyectado' }, `Bearer ${TOKEN}`);
    await verifyJwt()(req, reply());

    await authRbac(cache)(req, reply());

    expect(cache.resolveAndAuthorize).toHaveBeenCalledWith(
      {
        jti: 'jti-1',
        userId: 'user-1',
        iat: 1_700_000_000,
        perfilIds: [2, 3],
        action: 'GET_DELIVERY_CONTEXT',
      },
      'req-1',
    );
    expect(req.actionDescriptor).toEqual({
      subsistema: 'Delivery',
      clase: 'Contexto',
      metodo: 'miContexto',
    });
  });

  it('authRbac mapea REVOKED → 401, FORBIDDEN/UNKNOWN → 403 y fallo → 503', async () => {
    for (const [reason, code, status] of [
      [Reason.REVOKED, 'AUTH_TOKEN_INVALID', 401],
      [Reason.FORBIDDEN, 'FORBIDDEN', 403],
      [Reason.UNKNOWN_ACTION, 'FORBIDDEN', 403],
    ] as const) {
      const req = request(body, `Bearer ${TOKEN}`);
      await verifyJwt()(req, reply());
      await expect(authRbac(fakeCache(response(reason)))(req, reply())).rejects.toMatchObject({
        code,
        status,
      });
    }

    const req = request(body, `Bearer ${TOKEN}`);
    await verifyJwt()(req, reply());
    await expect(
      authRbac(fakeCache(response(Reason.OK), true))(req, reply()),
    ).rejects.toMatchObject({
      code: 'CACHE_UNAVAILABLE',
      status: 503,
    });
  });

  it('authRbac exige JWT previo y action (precedencia)', async () => {
    await expect(authRbac()(request(body), reply())).rejects.toMatchObject({
      code: 'AUTH_TOKEN_INVALID',
    });
    const req = request({}, `Bearer ${TOKEN}`);
    await verifyJwt()(req, reply());
    await expect(authRbac()(req, reply())).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
  });

  it('validate sanea params, rechaza extra y bloquea actions sin esquema', async () => {
    const req = request(body, `Bearer ${TOKEN}`);
    await verifyJwt()(req, reply());
    await authRbac()(req, reply());
    await validate()(req, reply());
    expect((req.body as { params: unknown }).params).toEqual({});

    const extra = request({ ...body, params: { inyectado: 1 } }, `Bearer ${TOKEN}`);
    await verifyJwt()(extra, reply());
    await authRbac()(extra, reply());
    await expect(validate()(extra, reply())).rejects.toMatchObject({
      code: 'VALIDATION_ERROR',
      status: 400,
    });

    const sinEsquema = request({ action: 'NO_EXISTE', params: {} }, `Bearer ${TOKEN}`);
    await verifyJwt()(sinEsquema, reply());
    await authRbac()(sinEsquema, reply());
    await expect(validate()(sinEsquema, reply())).rejects.toMatchObject({
      code: 'INTERNAL_ERROR',
      status: 500,
    });
  });

  it('validate no ejecuta sin descriptor resuelto', async () => {
    await expect(validate()(request(body), reply())).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });
});

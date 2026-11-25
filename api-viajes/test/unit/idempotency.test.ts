import type { FastifyReply, FastifyRequest } from 'fastify';
import { describe, expect, it } from 'vitest';
import { ErrorNegocio } from '../../src/errors/ErrorNegocio.js';
import type { UserContext } from '../../src/lib/context.js';
import { createIdempotency } from '../../src/middlewares/idempotency.js';

const CLAVE = '550e8400-e29b-41d4-a716-446655440000';
const contexto: UserContext = {
  usuarioId: '22222222-2222-4222-8222-222222222222',
  email: 'ana@example.com',
  perfiles: [1],
  requestId: 'req-idempotencia',
};

interface FakeRequest {
  body?: unknown;
  headers?: Record<string, string | string[] | undefined>;
  userContext?: UserContext;
  readonly id: string;
}

const run = async (
  action: string | undefined,
  cabecera?: string | string[],
  overrides: Partial<FakeRequest> = {},
): Promise<{ req: FakeRequest; error?: unknown }> => {
  const handler = createIdempotency();
  const req: FakeRequest = {
    body: action === undefined ? {} : { action, params: {} },
    headers: cabecera === undefined ? {} : { 'idempotency-key': cabecera },
    userContext: contexto,
    id: 'req-idempotencia',
    ...overrides,
  };

  let error: unknown;
  try {
    await handler(req as unknown as FastifyRequest, {} as FastifyReply, () => {});
  } catch (caught) {
    error = caught;
  }
  return { req, error };
};

const detalle = (error: unknown): string | undefined =>
  error instanceof ErrorNegocio ? error.message : undefined;

describe('middlewares/idempotency (015)', () => {
  it('AC-004: CREATE_PAYMENT exige Idempotency-Key (400 BAD_REQUEST)', async () => {
    const { error } = await run('CREATE_PAYMENT');
    expect(error).toBeInstanceOf(ErrorNegocio);
    expect((error as ErrorNegocio).code).toBe('BAD_REQUEST');
    expect((error as ErrorNegocio).status).toBe(400);
    expect(detalle(error)).toBe('PAYMENT_IDEMPOTENCY_REQUIRED');
  });

  it('AC-004: CREATE_PAYMENT rechaza longitudes fuera de 16…64 y caracteres no permitidos', async () => {
    for (const cabecera of ['a'.repeat(15), 'a'.repeat(65), 'clave con espacios', 'clave/barra']) {
      const { error } = await run('CREATE_PAYMENT', cabecera);
      expect(detalle(error), cabecera).toBe('PAYMENT_IDEMPOTENCY_INVALID');
      expect((error as ErrorNegocio).code).toBe('BAD_REQUEST');
    }
  });

  it('AC-004: CREATE_PAYMENT acepta los límites y reemplaza userContext con la clave', async () => {
    for (const cabecera of ['a'.repeat(16), CLAVE, 'a'.repeat(64)]) {
      const { req, error } = await run('CREATE_PAYMENT', cabecera);
      expect(error, cabecera).toBeUndefined();
      expect(req.userContext).toEqual({ ...contexto, idempotencyKey: cabecera });
      expect(req.userContext).not.toBe(contexto);
      expect(contexto).not.toHaveProperty('idempotencyKey');
    }
  });

  it('AC-004: las demás actions sin cabecera no se ven afectadas', async () => {
    for (const action of ['GET_MY_CONTEXT', 'GET_PAYMENT', 'LIST_MY_PAYMENTS']) {
      const { req, error } = await run(action);
      expect(error, action).toBeUndefined();
      expect(req.userContext, action).toBe(contexto);
      expect(req.userContext).not.toHaveProperty('idempotencyKey');
    }
  });

  it('AC-004: las demás actions validan el formato si la cabecera viene y la ignoran si es válida', async () => {
    const invalida = await run('GET_PAYMENT', 'corta');
    expect(detalle(invalida.error)).toBe('PAYMENT_IDEMPOTENCY_INVALID');

    const valida = await run('GET_PAYMENT', CLAVE);
    expect(valida.error).toBeUndefined();
    expect(valida.req.userContext?.idempotencyKey).toBe(CLAVE);
  });

  it('AC-004: sin userContext falla cerrado como token inválido', async () => {
    const { error } = await run('CREATE_PAYMENT', CLAVE, { userContext: undefined });
    expect((error as ErrorNegocio).code).toBe('AUTH_TOKEN_INVALID');
  });
});

import * as grpc from '@grpc/grpc-js';
import { describe, expect, it, vi } from 'vitest';
import type { ExecuteRequest, ExecuteResponse } from '../../src/grpc/deliveryProto.js';
import { createHandlers } from '../../src/grpc/handlers.js';
import { createHttpExecute, type ExecuteHttpRequest } from '../../src/grpc/httpExecute.js';
import type { Logger } from '../../src/lib/logger.js';

const logger = { debug: vi.fn(), error: vi.fn(), info: vi.fn() } as unknown as Logger;

const llamada = (metadata: grpc.Metadata, params: Record<string, unknown> = {}) =>
  ({
    metadata,
    request: {
      action: 'GET_DELIVERY_CONTEXT',
      params: {
        fields: Object.fromEntries(
          Object.entries(params).map(([clave, valor]) => [clave, { stringValue: String(valor) }]),
        ),
      },
    } as ExecuteRequest,
  }) as unknown as grpc.ServerUnaryCall<ExecuteRequest, ExecuteResponse>;

const invocar = async (
  execute: ReturnType<typeof vi.fn>,
  metadata: grpc.Metadata,
  params: Record<string, unknown> = {},
) => {
  const handlers = createHandlers({ logger, execute });
  return await new Promise<{
    error: grpc.ServiceError | null;
    response?: ExecuteResponse;
  }>((resolver) => {
    void handlers.Execute(llamada(metadata, params), (error, response) =>
      resolver({ error, response }),
    );
  });
};

describe('RPC DeliveryService.Execute (gateway → api-delivery)', () => {
  it('reutiliza el pipeline HTTP y conserva importes como cadenas decimales', async () => {
    const execute = vi.fn(async () => ({
      status: 200,
      body: { ok: true, data: { total: '12.50', items: [{ precio: '3.10' }] } },
    }));
    const metadata = new grpc.Metadata();
    metadata.set('authorization', 'Bearer token');
    metadata.set('idempotency-key', 'clave');
    metadata.set('x-request-id', 'gRPC-req.1');

    const { error, response } = await invocar(execute, metadata, { comercioId: 'com-1' });

    expect(error).toBeNull();
    expect(response?.ok).toBe(true);
    expect(response?.data.fields.total.stringValue).toBe('12.50');
    expect(
      response?.data.fields.items.listValue?.values[0]?.structValue?.fields.precio.stringValue,
    ).toBe('3.10');
    expect(execute).toHaveBeenCalledWith({
      id: 'gRPC-req.1',
      authorization: 'Bearer token',
      idempotencyKey: 'clave',
      action: 'GET_DELIVERY_CONTEXT',
      params: { comercioId: 'com-1' },
    });
  });

  it('traduce un problem+json a error gRPC con el código y status originales', async () => {
    const execute = vi.fn(async () => ({
      status: 401,
      body: {
        type: 'about:blank',
        status: 401,
        code: 'AUTH_TOKEN_INVALID',
        detail: 'Token inválido',
        instance: 'req',
      },
    }));

    const { error, response } = await invocar(execute, new grpc.Metadata());

    expect(response).toBeUndefined();
    expect(error?.code).toBe(grpc.status.UNAUTHENTICATED);
    expect(JSON.parse(error?.details ?? '{}')).toMatchObject({
      status: 401,
      code: 'AUTH_TOKEN_INVALID',
      detail: 'Token inválido',
    });
  });

  it('falla cerrado si el pipeline no devuelve el envelope esperado', async () => {
    const execute = vi.fn(async () => ({ status: 200, body: { ok: false } }));

    const { error } = await invocar(execute, new grpc.Metadata());

    expect(error?.code).toBe(grpc.status.INTERNAL);
    expect(JSON.parse(error?.details ?? '{}')).toMatchObject({
      status: 500,
      code: 'INTERNAL_ERROR',
    });
  });
});

describe('adaptador HTTP → RPC', () => {
  it('inyecta el mismo POST /execute con cabeceras y cuerpo reconstruidos', async () => {
    const inject = vi.fn(async () => ({
      statusCode: 200,
      json: () => ({ ok: true, data: {} }),
    }));
    const execute = createHttpExecute({ inject });
    const request: ExecuteHttpRequest = {
      id: 'req-1',
      authorization: 'Bearer token',
      idempotencyKey: 'clave',
      action: 'GET_DELIVERY_CONTEXT',
      params: { comercioId: 'com-1' },
    };

    await expect(execute(request)).resolves.toEqual({ status: 200, body: { ok: true, data: {} } });
    expect(inject).toHaveBeenCalledWith({
      method: 'POST',
      url: '/execute',
      headers: {
        'content-type': 'application/json',
        'x-request-id': 'req-1',
        authorization: 'Bearer token',
        'idempotency-key': 'clave',
      },
      payload: { action: 'GET_DELIVERY_CONTEXT', params: { comercioId: 'com-1' } },
    });
  });
});

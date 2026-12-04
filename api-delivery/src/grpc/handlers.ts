import * as grpc from '@grpc/grpc-js';
import type { Logger } from '../lib/logger.js';
import { resolveRequestId } from '../lib/requestId.js';
import type { ExecuteHttp } from './httpExecute.js';
import { type ExecuteRequest, type ExecuteResponse } from './deliveryProto.js';
import { fromStruct, toStruct } from './struct.js';

export interface HandlerDeps {
  readonly logger: Logger;
  readonly execute: ExecuteHttp;
}

/** Frontera fina: delega en el mismo pipeline de `POST /execute`, nunca en un BO. */
export type DeliveryHandlers = {
  Execute: grpc.handleUnaryCall<ExecuteRequest, ExecuteResponse>;
};

const metadataString = (metadata: grpc.Metadata, clave: string): string | undefined => {
  const raw = metadata.get(clave)[0];
  return typeof raw === 'string' ? raw : undefined;
};

/** Equivalencia `problem+json` → código gRPC (spec 001, D5). */
const grpcCodeFor = (status: number): grpc.status => {
  if (status === 401) return grpc.status.UNAUTHENTICATED;
  if (status === 403) return grpc.status.PERMISSION_DENIED;
  if (status === 404) return grpc.status.NOT_FOUND;
  if (status === 503) return grpc.status.UNAVAILABLE;
  if (status === 409) return grpc.status.ALREADY_EXISTS;
  if (status >= 400 && status < 500) return grpc.status.INVALID_ARGUMENT;
  return grpc.status.INTERNAL;
};

/** El gateway reconstruye el `problem+json` desde `details` (spec 001). */
const falloGrpc = (
  status: number,
  code: string,
  detail: string | undefined,
  requestId: string,
): grpc.ServiceError => ({
  name: 'ExecuteError',
  message: code,
  code: grpcCodeFor(status),
  details: JSON.stringify({
    type: 'about:blank',
    status,
    code,
    ...(detail !== undefined && detail.length > 0 ? { detail } : {}),
    instance: requestId,
  }),
  metadata: new grpc.Metadata(),
});

const problemaHttp = (body: unknown, status: number) => {
  const problem = body as { status?: unknown; code?: unknown; detail?: unknown } | null;
  return {
    status: typeof problem?.status === 'number' ? problem.status : status,
    code:
      typeof problem?.code === 'string' && problem.code.length > 0
        ? problem.code
        : 'INTERNAL_ERROR',
    detail: typeof problem?.detail === 'string' ? problem.detail : undefined,
  };
};

export const createHandlers = (deps: HandlerDeps): DeliveryHandlers => ({
  Execute: async (call, callback) => {
    const requestId = resolveRequestId(metadataString(call.metadata, 'x-request-id'));
    deps.logger.debug({ rpc: 'Execute', requestId }, 'RPC Execute');

    try {
      const respuesta = await deps.execute({
        id: requestId,
        authorization: metadataString(call.metadata, 'authorization'),
        idempotencyKey: metadataString(call.metadata, 'idempotency-key'),
        action: call.request.action,
        params: fromStruct(call.request.params) as Record<string, unknown>,
      });

      if (respuesta.status >= 400) {
        const problem = problemaHttp(respuesta.body, respuesta.status);
        callback(falloGrpc(problem.status, problem.code, problem.detail, requestId));
        return;
      }

      const envelope = respuesta.body as { ok?: unknown; data?: unknown } | null;
      if (envelope?.ok !== true) {
        callback(falloGrpc(500, 'INTERNAL_ERROR', undefined, requestId));
        return;
      }

      const response: ExecuteResponse = {
        ok: true,
        data: toStruct(envelope.data ?? {}),
        status: 0,
        code: '',
        detail: '',
        instance: requestId,
      };
      callback(null, response);
    } catch (error) {
      deps.logger.error({ err: error, rpc: 'Execute', requestId }, 'fallo al atender Execute');
      callback(falloGrpc(500, 'INTERNAL_ERROR', undefined, requestId));
    }
  },
});

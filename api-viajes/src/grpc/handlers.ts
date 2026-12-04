import * as grpc from '@grpc/grpc-js';
import { ErrorNegocio } from '../errors/ErrorNegocio.js';
import type { Logger } from '../lib/logger.js';
import { problemFromError } from '../lib/problem.js';
import { resolveRequestId } from '../lib/requestId.js';
import type { ExecuteAction } from '../services/executeAction.js';
import { type ExecuteRequest, type ExecuteResponse } from './viajesProto.js';
import { fromStruct, toStruct } from './struct.js';

export interface HandlerDeps {
  readonly logger: Logger;
  readonly executeAction: ExecuteAction;
}

/** Frontera fina: delega en el pipeline compartido, nunca en un BO directamente. */
export type ViajesHandlers = {
  Execute: grpc.handleUnaryCall<ExecuteRequest, ExecuteResponse>;
};

const requestIdDe = (metadata: grpc.Metadata): string => {
  const raw = metadata.get('x-request-id')[0];
  return resolveRequestId(typeof raw === 'string' ? raw : undefined);
};

/** Cabeceras HTTP propagadas por el traductor como metadata gRPC (spec 001, Q2). */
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

export const createHandlers = (deps: HandlerDeps): ViajesHandlers => ({
  Execute: async (call, callback) => {
    const requestId = requestIdDe(call.metadata);
    deps.logger.debug({ rpc: 'Execute', requestId }, 'RPC Execute');
    try {
      const result = await deps.executeAction({
        id: requestId,
        ip: '127.0.0.1',
        headers: {
          authorization: metadataString(call.metadata, 'authorization'),
          'idempotency-key': metadataString(call.metadata, 'idempotency-key'),
        },
        body: { action: call.request.action, params: fromStruct(call.request.params) as Record<string, unknown> },
      });
      const response: ExecuteResponse = {
        ok: result.ok,
        data: toStruct(result.data),
        status: 0,
        code: '',
        detail: '',
        instance: requestId,
      };
      callback(null, response);
    } catch (error) {
      if (error instanceof ErrorNegocio) {
        const problem = problemFromError(error, requestId);
        const fallo: grpc.ServiceError = {
          name: 'ExecuteError',
          message: error.code,
          code: grpcCodeFor(problem.status),
          details: JSON.stringify(problem),
          metadata: new grpc.Metadata(),
        };
        callback(fallo);
        return;
      }
      deps.logger.error({ err: error, rpc: 'Execute', requestId }, 'fallo al atender Execute');
      callback({ code: grpc.status.INTERNAL, message: 'internal error' });
    }
  },
});

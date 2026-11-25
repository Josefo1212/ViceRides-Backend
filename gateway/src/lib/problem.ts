import * as grpc from '@grpc/grpc-js';
import type { ExecuteResponseWire } from '../grpc/ExecuteClient.js';

/** Cuerpo application/problem+json reconstruido por el traductor. */
export interface ProblemDetails {
  type: string;
  title: string;
  status: number;
  code: string;
  detail?: string;
  instance?: string;
}

const TITLES: Record<number, string> = {
  400: 'Bad Request',
  401: 'Unauthorized',
  403: 'Forbidden',
  404: 'Not Found',
  409: 'Conflict',
  413: 'Payload Too Large',
  423: 'Locked',
  429: 'Too Many Requests',
  500: 'Internal Server Error',
  503: 'Service Unavailable',
};

const STATUS_BY_GRPC: Record<number, number> = {
  [grpc.status.INVALID_ARGUMENT]: 400,
  [grpc.status.UNAUTHENTICATED]: 401,
  [grpc.status.PERMISSION_DENIED]: 403,
  [grpc.status.NOT_FOUND]: 404,
  [grpc.status.ALREADY_EXISTS]: 409,
  [grpc.status.RESOURCE_EXHAUSTED]: 429,
  [grpc.status.UNAVAILABLE]: 503,
};

/** Construye un problem+json del gateway (codigo no necesariamente de negocio). */
export const problem = (
  status: number,
  code: string,
  detail?: string,
  instance?: string,
): ProblemDetails => ({
  type: 'about:blank',
  title: TITLES[status] ?? 'Internal Server Error',
  status,
  code,
  ...(detail !== undefined && detail.length > 0 ? { detail } : {}),
  ...(instance !== undefined && instance.length > 0 ? { instance } : {}),
});

/** El servicio serializa el problem+json en el campo details del error gRPC. */
export const problemFromGrpc = (error: unknown, requestId: string): ProblemDetails => {
  const fallo = error as { code?: unknown; details?: unknown };
  let transmitido: Partial<ProblemDetails> | undefined;
  if (typeof fallo.details === 'string' && fallo.details.length > 0) {
    try {
      transmitido = JSON.parse(fallo.details) as Partial<ProblemDetails>;
    } catch {
      transmitido = undefined;
    }
  }
  const codigoGrpc = typeof fallo.code === 'number' ? fallo.code : grpc.status.INTERNAL;
  const status =
    typeof transmitido?.status === 'number'
      ? transmitido.status
      : (STATUS_BY_GRPC[codigoGrpc] ?? 500);
  const code =
    typeof transmitido?.code === 'string' && transmitido.code.length > 0
      ? transmitido.code
      : 'INTERNAL_ERROR';
  const detail = typeof transmitido?.detail === 'string' ? transmitido.detail : undefined;
  return problem(status, code, detail, requestId);
};

/** Un envelope ok=false tambien puede llegar como respuesta gRPC normal. */
export const problemFromResponse = (
  response: ExecuteResponseWire,
  requestId: string,
): ProblemDetails =>
  problem(
    typeof response.status === 'number' && response.status > 0 ? response.status : 500,
    response.code !== '' ? response.code : 'INTERNAL_ERROR',
    response.detail,
    response.instance !== '' ? response.instance : requestId,
  );

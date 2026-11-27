/** Datos del RPC que el transporte HTTP necesita para reconstruir la petición. */
export interface ExecuteHttpRequest {
  readonly id: string;
  readonly authorization?: string;
  readonly idempotencyKey?: string;
  readonly action: string;
  readonly params: Record<string, unknown>;
}

export interface ExecuteHttpResponse {
  readonly status: number;
  readonly body: unknown;
}

/** Frontera fina del RPC con el pipeline HTTP ya existente. */
export type ExecuteHttp = (request: ExecuteHttpRequest) => Promise<ExecuteHttpResponse>;

/** Vista mínima de Fastify que basta para reutilizar `POST /execute`. */
export interface Injector {
  inject(opciones: {
    method: 'POST';
    url: '/execute';
    headers: Record<string, string>;
    payload: unknown;
  }): Promise<{ statusCode: number; json<T = unknown>(): T }>;
}

/**
 * El RPC no duplica el pipeline: llama al mismo `POST /execute` por `inject`.
 * Así JWT, RBAC, validación, BO y serialización de decimales son idénticos en
 * HTTP y en gRPC; el traductor solo cambia el transporte.
 */
export const createHttpExecute = (app: Injector): ExecuteHttp => {
  const execute: ExecuteHttp = async (request) => {
    const headers: Record<string, string> = {
      'content-type': 'application/json',
      'x-request-id': request.id,
    };
    if (request.authorization !== undefined) headers.authorization = request.authorization;
    if (request.idempotencyKey !== undefined) {
      headers['idempotency-key'] = request.idempotencyKey;
    }

    const respuesta = await app.inject({
      method: 'POST',
      url: '/execute',
      headers,
      payload: { action: request.action, params: request.params },
    });
    return { status: respuesta.statusCode, body: respuesta.json() };
  };
  return execute;
};

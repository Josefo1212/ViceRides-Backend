import * as grpc from '@grpc/grpc-js';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { GatewayClients } from '../grpc/clients.js';
import type { Logger } from '../lib/logger.js';
import {
  problem,
  problemFromGrpc,
  problemFromResponse,
  type ProblemDetails,
} from '../lib/problem.js';
import { fromStruct, toStruct } from '../lib/struct.js';

export interface ExecuteRoutesOptions {
  readonly clients: GatewayClients;
  readonly logger: Logger;
}

type ServiceName = 'auth' | 'viajes' | 'delivery';

interface ExecuteBody {
  action?: unknown;
  params?: unknown;
}

const DESTINOS: readonly ServiceName[] = ['auth', 'viajes', 'delivery'];

const esServicio = (valor: unknown): valor is ServiceName =>
  typeof valor === 'string' && DESTINOS.includes(valor.toLowerCase() as ServiceName);

const cabecera = (request: FastifyRequest, nombre: string): string | undefined => {
  const valor = request.headers[nombre];
  if (typeof valor === 'string') return valor;
  return Array.isArray(valor) ? valor[0] : undefined;
};

const responderFallo = (
  reply: FastifyReply,
  requestId: string,
  details: ProblemDetails,
): FastifyReply =>
  reply
    .code(details.status)
    .header('x-request-id', requestId)
    .type('application/problem+json')
    .send(details);

/** Unico endpoint interno del traductor; Nginx decide el servicio destino. */
export const routes = async (
  app: FastifyInstance,
  options: ExecuteRoutesOptions,
): Promise<void> => {
  app.get('/healthz', async () => ({ status: 'ok' }));

  app.post('/execute', async (request, reply) => {
    const destino = request.headers['x-gateway-service'];
    if (!esServicio(destino)) {
      return responderFallo(
        reply,
        request.id,
        problem(
          400,
          'BAD_REQUEST',
          'X-Gateway-Service debe ser auth, viajes o delivery',
          request.id,
        ),
      );
    }
    const servicio = destino.toLowerCase() as ServiceName;
    const body = request.body as ExecuteBody | undefined;
    if (typeof body?.action !== 'string' || body.action.length === 0) {
      return responderFallo(
        reply,
        request.id,
        problem(400, 'BAD_REQUEST', 'El cuerpo debe incluir action', request.id),
      );
    }
    const params = body.params ?? {};
    if (typeof params !== 'object' || params === null || Array.isArray(params)) {
      return responderFallo(
        reply,
        request.id,
        problem(400, 'BAD_REQUEST', 'params debe ser un objeto', request.id),
      );
    }

    const metadata = new grpc.Metadata();
    const authorization = cabecera(request, 'authorization');
    if (authorization !== undefined) metadata.set('authorization', authorization);
    metadata.set('x-request-id', request.id);
    const idempotencyKey = cabecera(request, 'idempotency-key');
    if (idempotencyKey !== undefined) metadata.set('idempotency-key', idempotencyKey);

    try {
      const respuesta = await options.clients[servicio].execute(
        { action: body.action, params: toStruct(params) },
        metadata,
      );
      if (!respuesta.ok) {
        return responderFallo(reply, request.id, problemFromResponse(respuesta, request.id));
      }
      return reply
        .code(200)
        .header('x-request-id', request.id)
        .send({ ok: true, data: fromStruct(respuesta.data) });
    } catch (error) {
      options.logger.debug(
        { rpc: 'Execute', servicio, requestId: request.id },
        'fallo al traducir la llamada',
      );
      return responderFallo(reply, request.id, problemFromGrpc(error, request.id));
    }
  });
};

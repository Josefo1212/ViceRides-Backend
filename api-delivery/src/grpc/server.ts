import * as grpc from '@grpc/grpc-js';
import type { Logger } from '../lib/logger.js';
import { loadDeliveryProto } from './deliveryProto.js';
import { createHandlers } from './handlers.js';
import type { ExecuteHttp } from './httpExecute.js';

export interface GrpcServerOptions {
  readonly host: string;
  readonly port: number;
  readonly logger: Logger;
  readonly execute: ExecuteHttp;
}

export interface GrpcServer {
  /** Enlaza el puerto y deja escuchando; devuelve el puerto efectivo. */
  start(): Promise<number>;
  /** Apagado ordenado: deja de aceptar llamadas nuevas y espera las en curso. */
  stop(): Promise<void>;
}

/**
 * Servidor gRPC propio de `api-delivery` (spec 001, Arts. 1.2 y 4.1). Expone
 * solo `DeliveryService.Execute`; el HTTP sigue siendo el contrato público y
 * el pipeline de seguridad es el mismo que usa `POST /execute`.
 */
export const createGrpcServer = (options: GrpcServerOptions): GrpcServer => {
  const { serviceDefinition } = loadDeliveryProto();
  const server = new grpc.Server();
  let started = false;

  server.addService(
    serviceDefinition,
    createHandlers({ logger: options.logger, execute: options.execute }),
  );

  const start = async (): Promise<number> => {
    const address = `${options.host}:${options.port}`;
    const port = await new Promise<number>((resolve, reject) => {
      server.bindAsync(address, grpc.ServerCredentials.createInsecure(), (error, boundPort) => {
        if (error) {
          reject(error);
          return;
        }
        resolve(boundPort);
      });
    });
    started = true;
    options.logger.info({ address, port }, 'servidor gRPC de delivery escuchando');
    return port;
  };

  const stop = async (): Promise<void> => {
    if (!started) return;
    started = false;
    await new Promise<void>((resolve, reject) => {
      server.tryShutdown((error) => (error ? reject(error) : resolve()));
    });
  };

  return { start, stop };
};

declare module 'fastify' {
  interface FastifyInstance {
    /** Servidor gRPC de delivery, decorado por `buildApp` (spec 001). */
    grpcServer: GrpcServer;
  }
}

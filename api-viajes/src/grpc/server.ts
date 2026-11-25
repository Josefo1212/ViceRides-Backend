import * as grpc from '@grpc/grpc-js';
import type { Logger } from '../lib/logger.js';
import type { ExecuteAction } from '../services/executeAction.js';
import { createHandlers } from './handlers.js';
import { loadViajesProto } from './viajesProto.js';

export interface GrpcServerOptions {
  readonly host: string;
  readonly port: number;
  readonly logger: Logger;
  readonly executeAction: ExecuteAction;
}

export interface GrpcServer {
  /** Enlaza el puerto y deja escuchando; devuelve el puerto efectivo. */
  start(): Promise<number>;
  /** Apagado ordenado: deja de aceptar llamadas nuevas y espera las en curso. */
  stop(): Promise<void>;
}

/**
 * Servidor gRPC propio de `api-viajes` (spec 001, Arts. 1.2 y 4.1). Expone
 * solo `ViajesService.Execute`; el HTTP/WS sigue siendo el contrato público y
 * el pipeline de seguridad es el mismo que usa `POST /execute`.
 */
export const createGrpcServer = (options: GrpcServerOptions): GrpcServer => {
  const { serviceDefinition } = loadViajesProto();
  const server = new grpc.Server();
  let started = false;

  server.addService(serviceDefinition, createHandlers({
    logger: options.logger,
    executeAction: options.executeAction,
  }));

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
    options.logger.info({ address, port }, 'servidor gRPC de viajes escuchando');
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
    /** Servidor gRPC de viajes, decorado por `buildApp` (spec 001). */
    grpcServer: GrpcServer;
  }
}

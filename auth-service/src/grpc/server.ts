import * as grpc from '@grpc/grpc-js';
import { ReflectionService } from '@grpc/reflection';
import type { Usuario } from '../bo/Session/Usuario.js';
import type { Logger } from '../lib/logger.js';
import type { ExecuteAction } from '../services/executeAction.js';
import type { JwtService } from '../services/JwtService.js';
import { loadAuthProto } from './authProto.js';
import { createHandlers } from './handlers.js';

export interface GrpcServerOptions {
  readonly host: string;
  readonly port: number;
  readonly jwt: JwtService;
  readonly usuario: Usuario;
  readonly logger: Logger;
  /** Pipeline compartido con `POST /execute` (spec 001). */
  readonly executeAction?: ExecuteAction;
  /** Server reflection (introspección): solo fuera de producción (Q3). */
  readonly enableReflection: boolean;
}

export interface GrpcServer {
  /** Enlaza el puerto y deja escuchando; devuelve el puerto efectivo. */
  start(): Promise<number>;
  /** Apagado ordenado: deja de aceptar llamadas nuevas y espera las en curso. */
  stop(): Promise<void>;
}

/**
 * Servidor gRPC con el contrato propio `proto/auth.proto` (Art. 1.2, 4.1). Es una
 * frontera fina: la lógica vive en los handlers y en los BO. `bindAsync` ya deja
 * el servidor escuchando (grpc-js ≥ 1.10), por lo que **no** se llama a
 * `server.start()` (evita el aviso de obsolescencia).
 */
export const createGrpcServer = (options: GrpcServerOptions): GrpcServer => {
  const { packageDefinition, serviceDefinition } = loadAuthProto();
  const server = new grpc.Server();

  server.addService(
    serviceDefinition,
    createHandlers({
      jwt: options.jwt,
      usuario: options.usuario,
      logger: options.logger,
      executeAction: options.executeAction,
    }),
  );

  if (options.enableReflection) {
    new ReflectionService(packageDefinition).addToServer(server);
  }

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
    options.logger.info({ address, port }, 'servidor gRPC escuchando');
    return port;
  };

  const stop = async (): Promise<void> => {
    await new Promise<void>((resolve, reject) => {
      server.tryShutdown((error) => (error ? reject(error) : resolve()));
    });
  };

  return { start, stop };
};

declare module 'fastify' {
  interface FastifyInstance {
    /** Servidor gRPC de identidad, decorado por `buildApp` (007). */
    grpcServer: GrpcServer;
  }
}

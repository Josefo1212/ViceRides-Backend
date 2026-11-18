import * as grpc from '@grpc/grpc-js';
import { ReflectionService } from '@grpc/reflection';
import type { CacheStore } from '../cache/CacheStore.js';
import type { Logger } from '../lib/logger.js';
import type { CacheRefresher } from '../services/CacheRefresher.js';
import { createHandlers } from './handlers.js';
import { loadCacheProto } from './proto.js';

export interface GrpcServerOptions {
  readonly host: string;
  readonly port: number;
  readonly store: CacheStore;
  readonly refresher: CacheRefresher;
  readonly adminToken: string;
  readonly logger: Logger;
  /** Server reflection (introspección): solo fuera de producción (Q1). */
  readonly enableReflection: boolean;
}

export interface GrpcServer {
  /** Enlaza el puerto y deja escuchando; devuelve el puerto efectivo. */
  start(): Promise<number>;
  /** Apagado ordenado: deja de aceptar llamadas nuevas y espera las en curso. */
  stop(): Promise<void>;
}

/**
 * Servidor gRPC con el contrato de `proto/cache.proto` (Art. 1.2). Es una
 * frontera fina: toda la lógica vive en `handlers`/`AuthorizationService`.
 * `bindAsync` ya deja el servidor escuchando (grpc-js ≥ 1.10), por lo que **no**
 * se llama a `server.start()` (evita el aviso de obsolescencia).
 */
export const createGrpcServer = (options: GrpcServerOptions): GrpcServer => {
  const { packageDefinition, serviceDefinition } = loadCacheProto();
  const server = new grpc.Server();

  server.addService(
    serviceDefinition,
    createHandlers({
      store: options.store,
      refresher: options.refresher,
      adminToken: options.adminToken,
      logger: options.logger,
    }),
  );

  if (options.enableReflection) {
    new ReflectionService(packageDefinition).addToServer(server);
  }

  const start = async (): Promise<number> => {
    const address = `${options.host}:${options.port}`;
    const port = await new Promise<number>((resolve, reject) => {
      server.bindAsync(address, grpc.ServerCredentials.createInsecure(), (error, boundPort) => {
        if (error !== null) {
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
      server.tryShutdown((error) => (error !== null ? reject(error) : resolve()));
    });
  };

  return { start, stop };
};

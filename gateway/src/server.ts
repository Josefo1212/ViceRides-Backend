import Fastify from 'fastify';
import type { Config } from './config/env.js';
import type { GatewayClients } from './grpc/clients.js';
import type { Logger } from './lib/logger.js';
import { resolveRequestId } from './lib/requestId.js';
import { routes } from './routes/execute.js';

export interface ServerOptions {
  readonly config: Config;
  readonly clients: GatewayClients;
  readonly logger: Logger;
}

/**
 * Tipo del servidor devuelto por Fastify con `loggerInstance`: el logger
 * proporcionado determine el parametro generico, por lo que se infiere de la
 * propia llamada a Fastify.
 */
type App = ReturnType<typeof Fastify>;

export interface GatewayServer {
  readonly app: App;
  start(): Promise<string>;
  stop(): Promise<void>;
}

/** Fastify interno: solo health y POST /execute, sin BD ni validacion JWT. */
export const buildServer = (options: ServerOptions): GatewayServer => {
  const app = Fastify({
    loggerInstance: options.logger,
    bodyLimit: options.config.HTTP_BODY_LIMIT_BYTES,
    requestTimeout: options.config.HTTP_REQUEST_TIMEOUT_MS,
    genReqId: (request) =>
      resolveRequestId(
        Array.isArray(request.headers['x-request-id'])
          ? request.headers['x-request-id'][0]
          : request.headers['x-request-id'],
      ),
  });

  void app.register(routes, { clients: options.clients, logger: options.logger });

  const start = async (): Promise<string> =>
    app.listen({ host: options.config.HOST, port: options.config.PORT });
  const stop = async (): Promise<void> => {
    await app.close();
  };

  return { app, start, stop };
};

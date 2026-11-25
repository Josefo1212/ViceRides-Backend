import { randomUUID } from 'node:crypto';
import Fastify from 'fastify';
import type { CacheStore } from './cache/CacheStore.js';
import type { Logger } from './lib/logger.js';
import { problem } from './lib/problem.js';
import { healthRoutes } from './routes/health.js';

export interface AppOptions {
  readonly store: CacheStore;
  readonly logger: Logger;
}

/**
 * Construye la app Fastify (síncrona). El `store` se inyecta: las pruebas lo
 * sustituyen y `index.ts` lo carga antes de escuchar. Solo se registran las
 * rutas de salud (Art. 5.2).
 */
export const buildApp = (options: AppOptions) => {
  const app = Fastify({
    loggerInstance: options.logger,
    genReqId: (request) => {
      const incoming = request.headers['x-request-id'];
      return typeof incoming === 'string' && incoming.length > 0 ? incoming : randomUUID();
    },
  });

  app.setErrorHandler((error, request, reply) => {
    request.log.error({ err: error }, 'error no controlado');
    void reply
      .code(500)
      .type('application/problem+json')
      .send(problem('INTERNAL_ERROR', request.id));
  });

  app.setNotFoundHandler((request, reply) => {
    void reply.code(404).type('application/problem+json').send(problem('NOT_FOUND', request.id));
  });

  void app.register(healthRoutes, { store: options.store });

  return app;
};

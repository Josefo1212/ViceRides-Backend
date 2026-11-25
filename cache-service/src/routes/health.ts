import type { FastifyInstance } from 'fastify';
import type { CacheStore } from '../cache/CacheStore.js';
import { problem } from '../lib/problem.js';

export interface HealthOptions {
  readonly store: CacheStore;
}

/**
 * Rutas de infraestructura (Art. 7.2). El HTTP de salud existe solo para los
 * *healthchecks*: no hay `POST /execute` ni `actions` (Art. 5.2).
 */
export const healthRoutes = async (app: FastifyInstance, options: HealthOptions): Promise<void> => {
  // Liveness: no toca la BD (FR-011).
  app.get('/healthz', async () => ({ status: 'ok' }));

  // Readiness: listo tras la primera carga completa de los mapas (FR-009).
  app.get('/readyz', async (request, reply) => {
    if (!options.store.isReady) {
      return reply
        .code(503)
        .type('application/problem+json')
        .send(problem('CACHE_NOT_READY', request.id));
    }
    return { status: 'ready' };
  });
};

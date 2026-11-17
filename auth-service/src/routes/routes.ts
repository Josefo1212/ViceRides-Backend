import type { FastifyInstance } from 'fastify';
import type { Database } from '../database/Database.js';
import { ErrorNegocio } from '../errors/ErrorNegocio.js';
import { problemFromError } from '../lib/problem.js';

export interface RoutesOptions {
  db: Database;
}

/**
 * Rutas de infraestructura del servicio.
 *
 * `/healthz` (vivo) y `/readyz` (dependencias listas). En 004 se agrega aquí
 * `POST /execute`, conectado a `security/Security.ts` y a los `middlewares/`.
 */
export const routes = async (app: FastifyInstance, options: RoutesOptions): Promise<void> => {
  app.get('/healthz', async () => ({ status: 'ok' }));

  app.get('/readyz', async (request, reply) => {
    const ready = await options.db.ping();
    if (!ready) {
      return reply
        .code(503)
        .type('application/problem+json')
        .send(
          problemFromError(
            ErrorNegocio.serviceUnavailable('La base de datos no responde'),
            request.id,
          ),
        );
    }
    return { status: 'ready' };
  });
};

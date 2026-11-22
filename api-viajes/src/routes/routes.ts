import type { FastifyInstance } from 'fastify';
import type { Database } from '../database/Database.js';
import { ErrorNegocio } from '../errors/ErrorNegocio.js';
import { problemFromError } from '../lib/problem.js';
import type { JwtVerifier } from '../services/JwtVerifier.js';
import type { ExecuteAction, ExecuteRequestLike } from '../services/executeAction.js';

export interface RoutesOptions {
  readonly db: Database;
  readonly jwtVerifier: JwtVerifier;
  readonly executeAction: ExecuteAction;
}

/**
 * Rutas de infraestructura y camino de ejecución del servicio.
 *
 * `/healthz` (vivo) y `/readyz` (dependencias listas: BD **y** JWKS) sin
 * autenticación, más `POST /execute`. El pipeline `verifyJwt → authRbac →
 * idempotency → validate → executeMethod` (Art. 3.3, 4.2, 4.5) vive en
 * `services/executeAction.ts` y se comparte con el RPC `Execute` del gateway
 * (spec 001).
 */
export const routes = async (app: FastifyInstance, options: RoutesOptions): Promise<void> => {
  app.get('/healthz', async () => ({ status: 'ok' }));

  app.get('/readyz', async (request, reply) => {
    const dbReady = await options.db.ping();
    if (!dbReady) {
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
    if (!options.jwtVerifier.ready) {
      return reply
        .code(503)
        .type('application/problem+json')
        .send(
          problemFromError(
            ErrorNegocio.serviceUnavailable('El JWKS de auth-service no está cargado'),
            request.id,
          ),
        );
    }
    return { status: 'ready' };
  });

  app.post('/execute', async (request) =>
    options.executeAction(request as unknown as ExecuteRequestLike),
  );
};

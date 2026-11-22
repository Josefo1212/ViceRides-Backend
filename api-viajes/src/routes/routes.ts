import type { FastifyInstance } from 'fastify';
import type { z } from 'zod';
import type { Database } from '../database/Database.js';
import { ErrorNegocio } from '../errors/ErrorNegocio.js';
import type { CacheClient } from '../grpc/CacheClient.js';
import type { Logger } from '../lib/logger.js';
import { problemFromError } from '../lib/problem.js';
import { createAuthRbac } from '../middlewares/authRbac.js';
import { createIdempotency } from '../middlewares/idempotency.js';
import { createValidate } from '../middlewares/validate.js';
import { createVerifyJwt } from '../middlewares/verifyJwt.js';
import type { Security } from '../security/Security.js';
import type { JwtVerifier } from '../services/JwtVerifier.js';

export interface RoutesOptions {
  readonly db: Database;
  readonly security: Security;
  readonly jwtVerifier: JwtVerifier;
  readonly cache: CacheClient;
  readonly logger: Logger;
  readonly schemaFor: (action: string) => z.ZodType | undefined;
}

/** Cuerpo de `POST /execute` (Art. 4.2). */
interface ExecuteBody {
  readonly action?: string;
  readonly params?: unknown;
}

/**
 * Rutas de infraestructura y camino de ejecución del servicio.
 *
 * `/healthz` (vivo) y `/readyz` (dependencias listas: BD **y** JWKS) sin
 * autenticación, más `POST /execute` con el pipeline `verifyJwt → authRbac →
 * idempotency → validate → executeMethod` (Art. 3.3, 4.2, 4.5).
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

  const verifyJwt = createVerifyJwt({ jwtVerifier: options.jwtVerifier });
  const authRbac = createAuthRbac({ cache: options.cache, logger: options.logger });
  const idempotency = createIdempotency();
  const validate = createValidate({ schemaFor: options.schemaFor });

  app.post(
    '/execute',
    { preHandler: [verifyJwt, authRbac, idempotency, validate] },
    async (request) => {
      const { actionDescriptor, userContext } = request;
      if (actionDescriptor === undefined || userContext === undefined) {
        throw ErrorNegocio.forbidden();
      }
      const body = request.body as ExecuteBody | undefined;
      const data = await options.security.executeMethod(
        actionDescriptor,
        body?.params,
        userContext,
      );
      return { ok: true, data };
    },
  );
};

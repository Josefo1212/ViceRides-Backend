import type { FastifyInstance } from 'fastify';
import type { z } from 'zod';
import type { Database } from '../database/Database.js';
import { ErrorNegocio } from '../errors/ErrorNegocio.js';
import type { CacheClient } from '../grpc/CacheClient.js';
import { audit } from '../lib/audit.js';
import type { Logger } from '../lib/logger.js';
import { problemFromError } from '../lib/problem.js';
import { createAuthRbac } from '../middlewares/authRbac.js';
import { createValidate } from '../middlewares/validate.js';
import { createVerifyJwt } from '../middlewares/verifyJwt.js';
import type { Security } from '../security/Security.js';
import type { JwtService } from '../services/JwtService.js';

export interface RoutesOptions {
  readonly db: Database;
  readonly security: Security;
  readonly jwt: JwtService;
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
 * `/healthz` (vivo) y `/readyz` (dependencias listas) sin autenticación, más
 * `POST /execute` con el pipeline `verifyJwt → authRbac → validate →
 * executeMethod` (Art. 3.3, 4.2, 4.5).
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

  const verifyJwt = createVerifyJwt({ jwt: options.jwt });
  const authRbac = createAuthRbac({ cache: options.cache, logger: options.logger });
  const validate = createValidate({ schemaFor: options.schemaFor });

  app.post('/execute', { preHandler: [verifyJwt, authRbac, validate] }, async (request) => {
    const { actionDescriptor, userContext } = request;
    if (actionDescriptor === undefined || userContext === undefined) {
      throw ErrorNegocio.forbidden();
    }
    const body = request.body as ExecuteBody | undefined;
    try {
      const data = await options.security.executeMethod(
        actionDescriptor,
        body?.params,
        userContext,
      );
      audit({
        event: 'RBAC_EXECUTE',
        outcome: 'success',
        requestId: request.id,
        userId: userContext.usuarioId,
        action: body?.action,
        ip: request.ip,
      });
      return { ok: true, data };
    } catch (error) {
      // El resultado del método se audita (Q3) con el `code` de negocio (nunca
      // el detalle interno); la respuesta del pipeline no cambia (Art. 3.3).
      audit({
        event: 'RBAC_EXECUTE',
        outcome: 'failure',
        requestId: request.id,
        userId: userContext.usuarioId,
        action: body?.action,
        reason: error instanceof ErrorNegocio ? error.code : 'INTERNAL_ERROR',
        ip: request.ip,
      });
      throw error;
    }
  });
};

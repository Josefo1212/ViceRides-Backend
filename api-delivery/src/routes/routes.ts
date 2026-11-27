import type { FastifyPluginAsync, preHandlerHookHandler } from 'fastify';
import { ErrorNegocio } from '../errors/ErrorNegocio.js';
import { serializarDecimales } from '../lib/decimal.js';
import type { Security } from '../security/Security.js';

export interface RoutesDeps {
  readonly security: Security;
  readonly verifyJwt: preHandlerHookHandler;
  readonly authRbac: preHandlerHookHandler;
  readonly validate: preHandlerHookHandler;
}

/** Cuerpo saneado por `validate`: la `action` ya fue autorizada por el caché. */
interface ExecuteBody {
  readonly params?: unknown;
}

/**
 * Único endpoint de ejecución (FR-009). El pipeline completo corre como
 * `preHandler` en orden estricto: JWT → RBAC → validación → BO. Ni subsistema,
 * clase o método ni identidad del usuario viajan en el body: vienen del JWT y
 * del descriptor devuelto por `cache-service`.
 */
export const createRoutes =
  (deps: RoutesDeps): FastifyPluginAsync =>
  async (app) => {
    app.post(
      '/execute',
      { preHandler: [deps.verifyJwt, deps.authRbac, deps.validate] },
      async (request) => {
        const { actionDescriptor, userContext } = request;
        if (actionDescriptor === undefined || userContext === undefined) {
          throw ErrorNegocio.internal('Contexto incompleto en /execute');
        }
        const body = request.body as ExecuteBody | undefined;
        const data = await deps.security.executeMethod(
          actionDescriptor,
          body?.params ?? {},
          userContext,
        );
        // Red de seguridad: ningún Decimal128 puede filtrarse como JSON BSON.
        return { ok: true, data: serializarDecimales(data) };
      },
    );
  };

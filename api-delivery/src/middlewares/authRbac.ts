import type { preHandlerHookHandler } from 'fastify';
import { ErrorNegocio } from '../errors/ErrorNegocio.js';
import type { CacheClient } from '../grpc/CacheClient.js';
import { Reason, type ResolveAndAuthorizeActionResponse } from '../grpc/proto.js';
import type { Logger } from '../lib/logger.js';

export interface AuthRbacDeps {
  readonly cache: CacheClient;
  readonly logger: Logger;
}

/** Cuerpo esperado de `POST /execute` (el resto se ignora aquí). */
interface ExecuteBody {
  readonly action?: unknown;
}

/**
 * Resuelve y autoriza la `action` en `cache-service` en un solo salto gRPC
 * (FR-006, Art. 3.3) y fija `request.actionDescriptor` a partir del **response**
 * (la ubicación `subsistema`/`clase`/`metodo` nunca proviene de la entrada).
 * Precedencia: `REVOKED` → 401, `UNKNOWN_ACTION`/`FORBIDDEN` → 403, `OK` →
 * continuar; fallo de transporte → 503 (falla cerrado). Sin mapas RBAC locales
 * ni revocaciones en RAM (NFR-002). Sin auditoría en `020` (Q7).
 */
export const createAuthRbac =
  (deps: AuthRbacDeps): preHandlerHookHandler =>
  async (request) => {
    const action = (request.body as ExecuteBody | undefined)?.action;
    if (typeof action !== 'string' || action.length === 0) {
      throw ErrorNegocio.validation('Falta la action');
    }

    const { accessClaims, userContext } = request;
    if (accessClaims === undefined || userContext === undefined) {
      throw ErrorNegocio.tokenInvalid();
    }

    let result: ResolveAndAuthorizeActionResponse;
    try {
      result = await deps.cache.resolveAndAuthorize(
        {
          jti: accessClaims.jti,
          userId: userContext.usuarioId,
          iat: accessClaims.iat,
          perfilIds: [...userContext.perfiles],
          action,
        },
        request.id,
      );
    } catch (error) {
      deps.logger.error({ err: error, requestId: request.id }, 'cache-service no disponible');
      throw ErrorNegocio.cacheUnavailable();
    }

    if (result.reason !== Reason.OK) {
      if (result.reason === Reason.REVOKED) throw ErrorNegocio.tokenInvalid();
      throw ErrorNegocio.forbidden();
    }

    request.actionDescriptor = {
      subsistema: result.subsistema,
      clase: result.clase,
      metodo: result.metodo,
    };
  };

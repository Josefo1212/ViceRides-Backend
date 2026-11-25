import type { preHandlerHookHandler } from 'fastify';
import { ErrorNegocio } from '../errors/ErrorNegocio.js';
import type { CacheClient } from '../grpc/CacheClient.js';
import { Reason, type ResolveAndAuthorizeActionResponse } from '../grpc/proto.js';
import { audit } from '../lib/audit.js';
import type { Logger } from '../lib/logger.js';

export interface AuthRbacDeps {
  readonly cache: CacheClient;
  readonly logger: Logger;
}

/** Cuerpo esperado de `POST /execute` (el resto se ignora aquí). */
interface ExecuteBody {
  readonly action?: unknown;
}

/** Motivo estable de la denegación para la auditoría (`motivo`, varchar(40)). */
const motivoDe = (reason: Reason): string => {
  switch (reason) {
    case Reason.REVOKED:
      return 'REVOKED';
    case Reason.UNKNOWN_ACTION:
      return 'UNKNOWN_ACTION';
    default:
      return 'FORBIDDEN';
  }
};

/**
 * Resuelve y autoriza la `action` en `cache-service` en un solo salto gRPC
 * (FR-005, Art. 3.3) y fija `request.actionDescriptor` a partir del **response**
 * (la ubicación `subsistema`/`clase`/`metodo` nunca proviene de la entrada).
 * Mapeo de `reason`: `OK` continúa; `REVOKED` → `401`; `UNKNOWN_ACTION`,
 * `FORBIDDEN` o desconocido → `403` (deny by default). Si `cache-service` no
 * responde, **falla cerrado** (`503`) registrando el fallo sin el token.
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
      result = await deps.cache.resolveAndAuthorize({
        jti: accessClaims.jti,
        userId: userContext.usuarioId,
        iat: accessClaims.iat,
        perfilIds: [...userContext.perfiles],
        action,
      });
    } catch (error) {
      deps.logger.error({ err: error, requestId: request.id }, 'cache-service no disponible');
      audit({
        event: 'RBAC_DENIED',
        outcome: 'failure',
        requestId: request.id,
        userId: userContext.usuarioId,
        action,
        reason: 'SERVICE_UNAVAILABLE',
        ip: request.ip,
      });
      throw ErrorNegocio.serviceUnavailable();
    }

    if (result.reason !== Reason.OK) {
      // Denegación: se audita el motivo (nunca el token) y se falla cerrado.
      audit({
        event: 'RBAC_DENIED',
        outcome: 'failure',
        requestId: request.id,
        userId: userContext.usuarioId,
        action,
        reason: motivoDe(result.reason),
        ip: request.ip,
      });
      if (result.reason === Reason.REVOKED) throw ErrorNegocio.tokenInvalid();
      throw ErrorNegocio.forbidden();
    }

    request.actionDescriptor = {
      subsistema: result.subsistema,
      clase: result.clase,
      metodo: result.metodo,
    };
  };

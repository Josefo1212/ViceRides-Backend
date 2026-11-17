import type { preHandlerHookHandler } from 'fastify';
import { ErrorNegocio } from '../errors/ErrorNegocio.js';
import type { Security } from '../security/Security.js';

export interface AuthRbacDeps {
  readonly security: Security;
}

/** Cuerpo esperado de `POST /execute` (el resto se ignora aquí). */
interface ExecuteBody {
  readonly action?: unknown;
}

/**
 * Resuelve la `action` con el `ActionMap` y autoriza con el
 * `PermissionMethodMap` (**deny by default**); fija `request.actionDescriptor`
 * (FR-006). Subsistema, clase y método NUNCA provienen de la entrada (Art. 3.3):
 * `action` desconocida o sin permiso → `403 FORBIDDEN`; envelope sin `action` →
 * `400 VALIDATION_ERROR`.
 */
export const createAuthRbac =
  (deps: AuthRbacDeps): preHandlerHookHandler =>
  async (request) => {
    const action = (request.body as ExecuteBody | undefined)?.action;
    if (typeof action !== 'string' || action.length === 0) {
      throw ErrorNegocio.validation('Falta la action');
    }

    const descriptor = deps.security.resolveAction(action);
    if (descriptor === undefined) throw ErrorNegocio.forbidden();

    const perfiles = request.userContext?.perfiles ?? [];
    if (!deps.security.isAllowed(descriptor, perfiles)) throw ErrorNegocio.forbidden();

    request.actionDescriptor = descriptor;
  };

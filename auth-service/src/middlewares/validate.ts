import type { preHandlerHookHandler } from 'fastify';
import type { z } from 'zod';
import { ErrorNegocio } from '../errors/ErrorNegocio.js';

export interface ValidateDeps {
  /** Esquema Zod de la `action`, o `undefined` si no está registrada. */
  readonly schemaFor: (action: string) => z.ZodType | undefined;
}

/** Cuerpo de `POST /execute`: la `action` elige el esquema; se sanea `params`. */
interface ExecuteBody {
  readonly action?: unknown;
  params?: unknown;
}

/**
 * Valida `params` con el esquema Zod de la `action` (FR-010, Art. 3.6). La
 * `action` es la misma que `authRbac` ya autorizó en `cache-service` (el
 * descriptor no la propaga, FR-008). Sin esquema registrado → `500
 * INTERNAL_ERROR` (hueco de servidor, no se ejecuta); `params` inválidos → `400
 * VALIDATION_ERROR`. Deja `params` saneado.
 */
export const createValidate =
  (deps: ValidateDeps): preHandlerHookHandler =>
  async (request) => {
    if (request.actionDescriptor === undefined) throw ErrorNegocio.forbidden();

    const body = request.body as ExecuteBody | undefined;
    const action = body?.action;
    if (typeof action !== 'string' || action.length === 0) throw ErrorNegocio.forbidden();

    const schema = deps.schemaFor(action);
    if (schema === undefined) {
      throw new ErrorNegocio('INTERNAL_ERROR', `Action sin esquema registrado: ${action}`, {
        expose: false,
      });
    }

    const parsed = schema.safeParse(body?.params ?? {});
    if (!parsed.success) {
      const detalle = parsed.error.issues
        .map((issue) => `${issue.path.join('.') || 'params'}: ${issue.message}`)
        .join('; ');
      throw ErrorNegocio.validation(detalle);
    }

    if (body !== undefined && typeof body === 'object') body.params = parsed.data;
  };

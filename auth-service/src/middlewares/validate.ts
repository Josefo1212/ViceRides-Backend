import type { preHandlerHookHandler } from 'fastify';
import type { z } from 'zod';
import { ErrorNegocio } from '../errors/ErrorNegocio.js';

export interface ValidateDeps {
  /** Esquema Zod de la `action`, o `undefined` si no está registrada. */
  readonly schemaFor: (action: string) => z.ZodType | undefined;
}

/** Cuerpo de `POST /execute`: solo se sanea `params`. */
interface ExecuteBody {
  params?: unknown;
}

/**
 * Valida `params` con el esquema Zod de la `action` resuelta (FR-007, Art. 3.6).
 * Sin esquema registrado → `500 INTERNAL_ERROR` (hueco de servidor, no se
 * ejecuta); `params` inválidos → `400 VALIDATION_ERROR`. Deja `params` saneado.
 */
export const createValidate =
  (deps: ValidateDeps): preHandlerHookHandler =>
  async (request) => {
    const descriptor = request.actionDescriptor;
    if (descriptor === undefined) throw ErrorNegocio.forbidden();

    const schema = deps.schemaFor(descriptor.action);
    if (schema === undefined) {
      throw new ErrorNegocio(
        'INTERNAL_ERROR',
        `Action sin esquema registrado: ${descriptor.action}`,
        { expose: false },
      );
    }

    const body = request.body as ExecuteBody | undefined;
    const parsed = schema.safeParse(body?.params ?? {});
    if (!parsed.success) {
      const detalle = parsed.error.issues
        .map((issue) => `${issue.path.join('.') || 'params'}: ${issue.message}`)
        .join('; ');
      throw ErrorNegocio.validation(detalle);
    }

    if (body !== undefined && typeof body === 'object') body.params = parsed.data;
  };

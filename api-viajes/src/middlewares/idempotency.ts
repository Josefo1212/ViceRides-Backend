import type { preHandlerHookHandler } from 'fastify';
import { ErrorNegocio } from '../errors/ErrorNegocio.js';

/** Formato de la cabecera acordado en el contrato HTTP de `015`. */
const IDEMPOTENCY_KEY = /^[A-Za-z0-9._:-]{16,64}$/;

/** Cuerpo de `POST /execute`: la `action` decide si la cabecera es obligatoria. */
interface ExecuteBody {
  readonly action?: unknown;
}

/**
 * Traduce `Idempotency-Key` al `UserContext` del BO (spec 015, AC-004).
 *
 * Se ejecuta después de `authRbac`, con la `action` ya autorizada. Es
 * obligatoria solo en `CREATE_PAYMENT`; en las demás actions se valida el
 * formato si viene. `ErrorCode` y `problem.ts` no cambian: los tokens estables
 * viajan en el `detail` del `400 BAD_REQUEST`. El contexto se **reemplaza** con
 * una copia inmutable, nunca se muta el objeto que creó `verifyJwt`.
 */
export const createIdempotency = (): preHandlerHookHandler => async (request) => {
  if (request.userContext === undefined) throw ErrorNegocio.tokenInvalid();

  const cabecera = request.headers['idempotency-key'];
  const clave = typeof cabecera === 'string' ? cabecera : undefined;
  if (clave !== undefined && !IDEMPOTENCY_KEY.test(clave)) {
    throw ErrorNegocio.badRequest('PAYMENT_IDEMPOTENCY_INVALID');
  }

  const action = (request.body as ExecuteBody | undefined)?.action;
  if (action === 'CREATE_PAYMENT' && clave === undefined) {
    throw ErrorNegocio.badRequest('PAYMENT_IDEMPOTENCY_REQUIRED');
  }

  if (clave !== undefined) {
    request.userContext = { ...request.userContext, idempotencyKey: clave };
  }
};

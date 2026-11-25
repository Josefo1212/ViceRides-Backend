import type { FastifyReply, FastifyRequest, preHandlerHookHandler } from 'fastify';
import type { z } from 'zod';
import { ErrorNegocio } from '../errors/ErrorNegocio.js';
import type { CacheClient } from '../grpc/CacheClient.js';
import type { AccessClaims, UserContext } from '../lib/context.js';
import type { Logger } from '../lib/logger.js';
import { createAuthRbac } from '../middlewares/authRbac.js';
import { createIdempotency } from '../middlewares/idempotency.js';
import { createValidate } from '../middlewares/validate.js';
import { createVerifyJwt } from '../middlewares/verifyJwt.js';
import type { ActionDescriptor, Security } from '../security/Security.js';
import type { JwtVerifier } from './JwtVerifier.js';

/** Cuerpo de `POST /execute` y, vía gRPC, del RPC `Execute` (Art. 4.2, spec 001). */
interface ExecuteBody {
  action?: unknown;
  params?: unknown;
}

/**
 * Vista mínima y compartida del request para los middlewares. Fastify la
 * satisface directamente; la frontera gRPC construye una equivalente con la
 * metadata recibida (spec 001, D4). Nunca contiene el token crudo.
 */
export interface ExecuteRequestLike {
  readonly id: string;
  readonly ip: string;
  readonly headers: Record<string, string | string[] | undefined>;
  body?: unknown;
  userContext?: UserContext;
  accessClaims?: AccessClaims;
  actionDescriptor?: ActionDescriptor;
}

export interface ExecuteActionDeps {
  readonly security: Security;
  readonly jwtVerifier: JwtVerifier;
  readonly cache: CacheClient;
  readonly logger: Logger;
  readonly schemaFor: (action: string) => z.ZodType | undefined;
}

export interface ExecuteActionResult {
  readonly ok: true;
  readonly data: unknown;
}

export type ExecuteAction = (request: ExecuteRequestLike) => Promise<ExecuteActionResult>;

type AsyncHook = (
  request: FastifyRequest,
  reply: FastifyReply,
) => Promise<unknown> | unknown;

/**
 * Pipeline único `verifyJwt → authRbac → idempotency → validate →
 * executeMethod` (Art. 3.3). Los hooks HTTP y el RPC `Execute` llaman a esta
 * misma función: la seguridad no se duplica y el BO sigue recibiendo solo
 * `UserContext` (Art. 4.5).
 */
export const createExecuteAction = (deps: ExecuteActionDeps): ExecuteAction => {
  const verifyJwt = createVerifyJwt({ jwtVerifier: deps.jwtVerifier });
  const authRbac = createAuthRbac({ cache: deps.cache, logger: deps.logger });
  const idempotency = createIdempotency();
  const validate = createValidate({ schemaFor: deps.schemaFor });
  const reply = {} as FastifyReply;

  const ejecutar = async (hook: preHandlerHookHandler, request: FastifyRequest): Promise<void> => {
    await (hook as unknown as AsyncHook)(request, reply);
  };

  return async (request) => {
    const fastifyRequest = request as unknown as FastifyRequest;
    await ejecutar(verifyJwt, fastifyRequest);
    await ejecutar(authRbac, fastifyRequest);
    await ejecutar(idempotency, fastifyRequest);
    await ejecutar(validate, fastifyRequest);

    const { actionDescriptor, userContext } = request;
    if (actionDescriptor === undefined || userContext === undefined) {
      throw ErrorNegocio.forbidden();
    }

    const body = request.body as ExecuteBody | undefined;
    const data = await deps.security.executeMethod(actionDescriptor, body?.params, userContext);
    return { ok: true, data };
  };
};

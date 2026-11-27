import Fastify from 'fastify';
import type { Config } from './config/env.js';
import type { Database } from './database/Database.js';
import { schemaFor } from './dtos/actions.js';
import { ErrorNegocio } from './errors/ErrorNegocio.js';
import { createAuthClient, type AuthClient } from './grpc/AuthClient.js';
import { createCacheClient, type CacheClient } from './grpc/CacheClient.js';
import { createHttpExecute } from './grpc/httpExecute.js';
import { createGrpcServer } from './grpc/server.js';
import type { Logger } from './lib/logger.js';
import { problemFromError, type ProblemDetails } from './lib/problem.js';
import { resolveRequestId } from './lib/requestId.js';
import { createAuthRbac } from './middlewares/authRbac.js';
import { createValidate } from './middlewares/validate.js';
import { createVerifyJwt } from './middlewares/verifyJwt.js';
import { createHealthRoutes, type Readiness } from './routes/health.js';
import { createRoutes } from './routes/routes.js';
import { createSecurity, type Security } from './security/Security.js';
import type { JwtVerifier } from './services/JwtVerifier.js';

export interface AppOptions {
  readonly config: Config;
  readonly db: Database;
  readonly logger: Logger;
  /** Verificado y cargado antes por `index.ts`: `buildApp` nunca toca la red. */
  readonly jwtVerifier: JwtVerifier;
  readonly security?: Security;
  readonly cache?: CacheClient;
  readonly auth?: AuthClient;
  readonly readiness?: Readiness;
}

/**
 * Composition root de `api-delivery` (Art. 4.2, 7.2). Es **síncrono**: el JWKS
 * se carga en `index.ts` antes de crear la app (fail-fast, Q2) y `/readyz`
 * consulta el estado compartido `readiness`. Sin WebSocket, sin auditoría, sin
 * `Idempotency-Key` y sin enrutado propio de `/api/delivery/` (Q6/Q7).
 */
export const buildApp = (options: AppOptions) => {
  const app = Fastify({
    loggerInstance: options.logger,
    genReqId: (request) => {
      const incoming = request.headers['x-request-id'];
      return resolveRequestId(typeof incoming === 'string' ? incoming : undefined);
    },
  });

  app.decorateRequest('userContext', undefined);
  app.decorateRequest('accessClaims', undefined);
  app.decorateRequest('actionDescriptor', undefined);

  app.setErrorHandler((error, request, reply) => {
    if (error instanceof ErrorNegocio) {
      void reply
        .code(error.status)
        .type('application/problem+json')
        .send(problemFromError(error, request.id));
      return;
    }
    request.log.error({ err: error }, 'error no controlado');
    const problem: ProblemDetails = {
      type: 'about:blank',
      title: 'Internal Server Error',
      status: 500,
      code: 'INTERNAL_ERROR',
      instance: request.id,
    };
    void reply.code(500).type('application/problem+json').send(problem);
  });

  const security = options.security ?? createSecurity({ db: options.db });
  const cache =
    options.cache ??
    createCacheClient({
      address: options.config.CACHE_GRPC_ADDRESS,
      timeoutMs: options.config.CACHE_GRPC_TIMEOUT_MS,
    });
  const auth =
    options.auth ??
    createAuthClient({
      address: options.config.AUTH_GRPC_ADDRESS,
      timeoutMs: options.config.AUTH_GRPC_TIMEOUT_MS,
    });
  const readiness = options.readiness ?? { ready: false };

  app.decorate('security', security);
  app.decorate('cache', cache);
  app.decorate('auth', auth);
  app.decorate('jwtVerifier', options.jwtVerifier);

  void app.register(createHealthRoutes(readiness));
  void app.register(
    createRoutes({
      security,
      verifyJwt: createVerifyJwt({ jwtVerifier: options.jwtVerifier }),
      authRbac: createAuthRbac({ cache, logger: options.logger }),
      validate: createValidate({ schemaFor }),
    }),
  );

  // El RPC reutiliza el pipeline HTTP por `inject`; `startServer` decide cuándo
  // enlazar el puerto gRPC (después de que HTTP esté listo).
  app.decorate(
    'grpcServer',
    createGrpcServer({
      host: options.config.HOST,
      port: options.config.GRPC_PORT,
      logger: options.logger,
      execute: createHttpExecute(app),
    }),
  );

  return app;
};

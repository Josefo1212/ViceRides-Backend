import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import cookie from '@fastify/cookie';
import Fastify from 'fastify';
import { loadQueryCatalog } from './bo/Security/loader.js';
import type { Config } from './config/env.js';
import type { Database } from './database/Database.js';
import { ErrorNegocio } from './errors/ErrorNegocio.js';
import type { Logger } from './lib/logger.js';
import { problemFromError, type ProblemDetails } from './lib/problem.js';
import { authRoutes } from './routes/authRoutes.js';
import { routes } from './routes/routes.js';
import { createRevokedTokensSet, type RevokedTokensSet } from './security/RevokedTokensSet.js';
import { createJwtService } from './services/JwtService.js';
import { createPasswordService } from './services/PasswordService.js';

export interface AppOptions {
  config: Config;
  db: Database;
  logger: Logger;
  /** Permite inyectar el conjunto de `jti` revocados en las pruebas. */
  revoked?: RevokedTokensSet;
}

// En desarrollo resuelve a `src/`; en el build, `scripts/copy-assets.mjs` copia
// el catálogo a `dist/` con la misma ruta relativa.
const QUERIES_PATH = fileURLToPath(new URL('./bo/Security/queries.yaml', import.meta.url));

export const buildApp = (options: AppOptions) => {
  const app = Fastify({
    loggerInstance: options.logger,
    genReqId: () => randomUUID(),
  });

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
    };
    void reply.code(500).type('application/problem+json').send(problem);
  });

  app.setNotFoundHandler((request, reply) => {
    void reply
      .code(404)
      .type('application/problem+json')
      .send(problemFromError(ErrorNegocio.notFound(), request.id));
  });

  const password = createPasswordService({
    memoryCost: options.config.ARGON2_MEMORY_KIB,
    timeCost: options.config.ARGON2_TIME_COST,
    parallelism: options.config.ARGON2_PARALLELISM,
  });
  const queries = loadQueryCatalog(QUERIES_PATH);
  const jwt = createJwtService({
    alg: options.config.JWT_ALG,
    kid: options.config.JWT_KID,
    issuer: options.config.JWT_ISSUER,
    audience: options.config.JWT_AUDIENCE,
    privateKeyPem: options.config.JWT_PRIVATE_KEY,
    publicKeyPem: options.config.JWT_PUBLIC_KEY,
    accessTtlSeconds: options.config.ACCESS_TOKEN_TTL_MIN * 60,
  });
  const revoked = options.revoked ?? createRevokedTokensSet();

  void app.register(cookie);
  void app.register(routes, { db: options.db });
  void app.register(authRoutes, {
    db: options.db,
    password,
    lockout: {
      maxIntentos: options.config.AUTH_MAX_INTENTOS,
      minutosBloqueo: options.config.AUTH_BLOQUEO_MINUTOS,
    },
    queries,
    passwordMinLength: options.config.AUTH_PASSWORD_MIN_LENGTH,
    jwt,
    revoked,
    cookie: {
      name: options.config.REFRESH_COOKIE_NAME,
      path: options.config.REFRESH_COOKIE_PATH,
      secure: options.config.COOKIE_SECURE,
    },
    refreshTtlMs: options.config.REFRESH_TOKEN_TTL_DIAS * 24 * 60 * 60 * 1000,
  });

  return app;
};

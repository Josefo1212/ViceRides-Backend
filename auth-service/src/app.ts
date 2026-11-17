import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import Fastify from 'fastify';
import { loadQueryCatalog } from './bo/Security/loader.js';
import type { Config } from './config/env.js';
import type { Database } from './database/Database.js';
import { ErrorNegocio } from './errors/ErrorNegocio.js';
import type { Logger } from './lib/logger.js';
import { problemFromError, type ProblemDetails } from './lib/problem.js';
import { authRoutes } from './routes/authRoutes.js';
import { routes } from './routes/routes.js';
import { createPasswordService } from './services/PasswordService.js';

export interface AppOptions {
  config: Config;
  db: Database;
  logger: Logger;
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
  });

  return app;
};

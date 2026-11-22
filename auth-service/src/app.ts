import { fileURLToPath } from 'node:url';
import cookie from '@fastify/cookie';
import Fastify from 'fastify';
import { Evento } from './bo/Auditoria/Evento.js';
import { loadQueryCatalog } from './bo/Session/loader.js';
import { Usuario } from './bo/Session/Usuario.js';
import type { Config } from './config/env.js';
import type { Database } from './database/Database.js';
import { schemaFor } from './dtos/actions.js';
import { ErrorNegocio } from './errors/ErrorNegocio.js';
import { createCacheClient, type CacheClient } from './grpc/CacheClient.js';
import { createGrpcServer } from './grpc/server.js';
import { createAuditPort, setAuditPort } from './lib/audit.js';
import { setInvalidationPort, type InvalidationPort } from './lib/invalidation.js';
import type { Logger } from './lib/logger.js';
import { problemFromError, type ProblemDetails } from './lib/problem.js';
import { resolveRequestId } from './lib/requestId.js';
import { authRoutes } from './routes/authRoutes.js';
import { routes } from './routes/routes.js';
import { createSecurity, type Security } from './security/Security.js';
import { createExecuteAction } from './services/executeAction.js';
import { createJwtService } from './services/JwtService.js';
import { createPasswordService } from './services/PasswordService.js';

export interface AppOptions {
  config: Config;
  db: Database;
  logger: Logger;
  /** Permite inyectar el motor (con sus cachés ya cargadas) en las pruebas. */
  security?: Security;
  /** Permite inyectar el cliente de `cache-service` en las pruebas (005). */
  cache?: CacheClient;
}

// En desarrollo resuelve a `src/`; en el build, `scripts/copy-assets.mjs` copia
// el catálogo a `dist/` con la misma ruta relativa. Solo el subsistema Session
// se carga aquí: los BO de Security (motor de reflexión) cargan el suyo al
// importarse.
const SESSION_QUERIES_PATH = fileURLToPath(new URL('./bo/Session/queries.yaml', import.meta.url));

export const buildApp = (options: AppOptions) => {
  const app = Fastify({
    loggerInstance: options.logger,
    // Endurecimiento HTTP (FR-009, FR-010): límites y timeouts explícitos y
    // configurables, y `trustProxy` para resolver la IP real tras el gateway.
    bodyLimit: options.config.HTTP_BODY_LIMIT_BYTES,
    requestTimeout: options.config.HTTP_REQUEST_TIMEOUT_MS,
    connectionTimeout: options.config.HTTP_CONNECTION_TIMEOUT_MS,
    keepAliveTimeout: options.config.HTTP_KEEPALIVE_TIMEOUT_MS,
    // Fastify 5 deprecó el `maxParamLength` de nivel superior; el valor vive en
    // `routerOptions` (mismo efecto, sin aviso FSTDEP022).
    routerOptions: { maxParamLength: options.config.HTTP_MAX_PARAM_LENGTH },
    trustProxy: options.config.HTTP_TRUST_PROXY,
    genReqId: (request) => {
      const incoming = request.headers['x-request-id'];
      return resolveRequestId(typeof incoming === 'string' ? incoming : undefined);
    },
  });

  app.decorateRequest('userContext', undefined);
  app.decorateRequest('actionDescriptor', undefined);

  app.setErrorHandler((error, request, reply) => {
    if (error instanceof ErrorNegocio) {
      void reply
        .code(error.status)
        .type('application/problem+json')
        .send(problemFromError(error, request.id));
      return;
    }
    // Error de transporte de Fastify por exceder `bodyLimit` (FR-009): se
    // preserva el `413` como `problem+json` con código estable (FR-012).
    if ((error as { statusCode?: unknown }).statusCode === 413) {
      const problem: ProblemDetails = {
        type: 'about:blank',
        title: 'Payload Too Large',
        status: 413,
        code: 'PAYLOAD_TOO_LARGE',
        instance: request.id,
      };
      void reply.code(413).type('application/problem+json').send(problem);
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
  const queries = loadQueryCatalog(SESSION_QUERIES_PATH);
  const jwt = createJwtService({
    alg: options.config.JWT_ALG,
    kid: options.config.JWT_KID,
    issuer: options.config.JWT_ISSUER,
    audience: options.config.JWT_AUDIENCE,
    privateKeyPem: options.config.JWT_PRIVATE_KEY,
    publicKeyPem: options.config.JWT_PUBLIC_KEY,
    accessTtlSeconds: options.config.ACCESS_TOKEN_TTL_MIN * 60,
  });
  const security = options.security ?? createSecurity({ db: options.db });
  const cache =
    options.cache ??
    createCacheClient({
      address: options.config.CACHE_GRPC_ADDRESS,
      adminToken: options.config.CACHE_ADMIN_TOKEN,
      timeoutMs: options.config.CACHE_GRPC_TIMEOUT_MS,
    });
  app.decorate('security', security);
  app.decorate('cache', cache);

  // Pipeline compartido por `POST /execute` y por el RPC `Execute` del gateway
  // (spec 001, D4). Los middlewares no se duplican: ambos transportes llegan a
  // la misma función con una vista mínima del request.
  const executeAction = createExecuteAction({
    security,
    jwt,
    cache,
    logger: options.logger,
    schemaFor,
  });

  // Servidor gRPC de identidad (007): contexto del usuario y JWKS por la red
  // interna, sin HTTP entre servicios. Se apoya en el mismo `jwt` y en un BO
  // `Usuario` del *composition root*; las pruebas pueden usar uno directo.
  const usuarioGrpc = new Usuario(options.db, {
    password,
    lockout: {
      maxIntentos: options.config.AUTH_MAX_INTENTOS,
      minutosBloqueo: options.config.AUTH_BLOQUEO_MINUTOS,
    },
    queries,
  });
  const grpcServer = createGrpcServer({
    host: options.config.HOST,
    port: options.config.GRPC_PORT,
    jwt,
    usuario: usuarioGrpc,
    logger: options.logger,
    executeAction,
    enableReflection: options.config.NODE_ENV !== 'production',
  });
  app.decorate('grpcServer', grpcServer);

  // Puerto de invalidación (spec 006): los BO piden recargar permisos o revocar
  // los tokens de un usuario; el adaptador lo traduce al `CacheClient` con
  // best-effort (nunca registra el token ni la credencial, Art. 3.7).
  const invalidationPort: InvalidationPort = {
    reloadPermissions: async () => {
      try {
        await cache.reloadPermissions();
      } catch (error) {
        options.logger.error({ err: error }, 'no se pudo notificar ReloadPermissions');
      }
    },
    revokeUserTokens: async (userId) => {
      try {
        await cache.revokeUserTokens({ userId, since: Math.floor(Date.now() / 1000) });
      } catch (error) {
        options.logger.error({ err: error }, 'no se pudo notificar RevokeUserTokens');
      }
    },
  };
  setInvalidationPort(invalidationPort);

  // Puerto de auditoría (spec 008): los BO, el middleware y la ruta emiten
  // eventos; el adaptador los registra en pino y los persiste con el BO
  // `Auditoria.Evento` de forma best-effort (nunca comparte la transacción de
  // negocio, FR-017; nunca registra secretos ni PII en claro, FR-005).
  setAuditPort(createAuditPort({ logger: options.logger, sink: new Evento(options.db) }));

  void app.register(cookie);
  void app.register(routes, { db: options.db, executeAction });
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
    cache,
    logger: options.logger,
    cookie: {
      name: options.config.REFRESH_COOKIE_NAME,
      path: options.config.REFRESH_COOKIE_PATH,
      secure: options.config.COOKIE_SECURE,
    },
    refreshTtlMs: options.config.REFRESH_TOKEN_TTL_DIAS * 24 * 60 * 60 * 1000,
    jwksMaxAgeSeconds: options.config.ACCESS_TOKEN_TTL_MIN * 60,
  });

  return app;
};

import websocket from '@fastify/websocket';
import Fastify, { type FastifyInstance } from 'fastify';
import type { Config } from './config/env.js';
import type { Database } from './database/Database.js';
import { schemaFor } from './dtos/actions.js';
import { ErrorNegocio } from './errors/ErrorNegocio.js';
import { createAuthClient, type AuthClient } from './grpc/AuthClient.js';
import { createCacheClient, type CacheClient } from './grpc/CacheClient.js';
import { createGrpcServer } from './grpc/server.js';
import { setBoLogger } from './lib/bo-log.js';
import { createEventBus, setEventPublisher } from './lib/events.js';
import { setIdentityPort } from './lib/identity.js';
import type { Logger } from './lib/logger.js';
import { problemFromError, type ProblemDetails } from './lib/problem.js';
import { resolveRequestId } from './lib/requestId.js';
import { routes } from './routes/routes.js';
import { wsErrorHandler, wsRoutes } from './routes/ws.js';
import { createSecurity, type Security } from './security/Security.js';
import { createExecuteAction } from './services/executeAction.js';
import { createJwtVerifier, type JwtVerifier } from './services/JwtVerifier.js';

/** Límite de mensaje WS (1 MiB) y subprotocolo único admitido (spec 014). */
const WS_MAX_PAYLOAD = 1_048_576;
const BEARER_SUBPROTOCOL = 'bearer';

/**
 * `handleProtocols`: el cliente ofrece `Sec-WebSocket-Protocol: bearer, <jwt>`.
 * Se selecciona `bearer` y el token se lee después en `preValidation` (T-012);
 * sin ese subprotocolo el *upgrade* se rechaza (fallo cerrado, Art. 3.7).
 */
const handleProtocols = (protocols: Set<string>): string | false =>
  protocols.has(BEARER_SUBPROTOCOL) ? BEARER_SUBPROTOCOL : false;

/**
 * `preClose`: cierra los clientes con `1001` antes de cerrar el servidor WS,
 * de modo que `SIGTERM` termine con `0` aunque haya conexiones vivas (AC-022).
 */
const preClose = function (this: FastifyInstance, done: () => void): void {
  const server = this.websocketServer;
  for (const socket of server.clients) {
    socket.close(1001, 'Servicio apagándose');
  }
  server.close(done);
};

export interface AppOptions {
  readonly config: Config;
  readonly db: Database;
  readonly logger: Logger;
  /** Permite inyectar el motor en las pruebas. */
  readonly security?: Security;
  /** Permite inyectar el cliente de `cache-service` en las pruebas (T-006). */
  readonly cache?: CacheClient;
  /** Permite inyectar el cliente de `auth-service` en las pruebas (T-007). */
  readonly auth?: AuthClient;
  /** Permite inyectar el verificador (con JWKS de prueba) en las pruebas. */
  readonly jwtVerifier?: JwtVerifier;
}

/**
 * Composition root de `api-viajes` (Art. 4.2, 7.2).
 *
 * `buildApp` es **síncrono**: no toca la red. La carga del JWKS ocurre en
 * `index.ts` (`jwtVerifier.load()`) antes de `listen`, de modo que el arranque
 * falla rápido (Q3) y `/readyz` refleja el estado real. Las pruebas inyectan
 * `security`, `cache`, `auth` y `jwtVerifier`.
 */
export const buildApp = (options: AppOptions) => {
  const app = Fastify({
    loggerInstance: options.logger,
    // Endurecimiento HTTP (FR-021): límites y timeouts explícitos, y
    // `trustProxy` para resolver la IP real tras el gateway (Art. 1.2).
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

  // WS sobre el mismo Fastify: `preClose` garantiza apagado limpio (AC-022).
  // Se registra antes que las rutas para que `websocket: true` esté disponible.
  void app.register(websocket, {
    options: { maxPayload: WS_MAX_PAYLOAD, clientTracking: true, handleProtocols },
    errorHandler: wsErrorHandler,
    preClose,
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
    // Error de transporte de Fastify por exceder `bodyLimit` (FR-021): se
    // preserva el `413` como `problem+json` con código estable.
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
  const jwtVerifier =
    options.jwtVerifier ??
    createJwtVerifier({
      auth,
      alg: options.config.JWT_ALG,
      issuer: options.config.JWT_ISSUER,
      audience: options.config.JWT_AUDIENCE,
    });

  // Pipeline compartido por `POST /execute` y por el RPC `Execute` del gateway
  // (spec 001, D4). Los middlewares no se duplican: ambos transportes llegan a
  // la misma función con una vista mínima del request.
  const executeAction = createExecuteAction({
    security,
    jwtVerifier,
    cache,
    logger: options.logger,
    schemaFor,
  });

  // Servidor gRPC propio (spec 001): expone `ViajesService.Execute` en la red
  // interna. No sustituye al HTTP/WS ni valida por sí mismo: usa el pipeline.
  const grpcServer = createGrpcServer({
    host: options.config.HOST,
    port: options.config.GRPC_PORT,
    logger: options.logger,
    executeAction,
  });
  app.decorate('grpcServer', grpcServer);

  setBoLogger(options.logger);

  // Bus efímero del ciclo de viaje (spec 014): el mismo publicador lo usan los
  // BO y la ruta WS, sin persistencia ni replay (Art. 5.2, FR-013).
  const eventBus = createEventBus({ logger: options.logger });
  setEventPublisher(eventBus, options.logger);

  // Puerto de identidad (spec 012): los BO resuelven `persona`/`usuario` por
  // gRPC (Art. 1.2, 1.3) sin importar `grpc/` (Art. 5.2). Solo lectura: mapea el
  // contrato al `PersonaContext` local y descarta lo no encontrado.
  setIdentityPort({
    getUserContext: async (userId) => {
      const response = await auth.getUserContext({ userId });
      if (!response.found) return undefined;
      return {
        found: true,
        personaId: response.personaId,
        userId: response.userId,
        email: response.email,
        fullName: response.fullName,
        active: response.active,
        ciudadId: response.ciudadId,
      };
    },
    getPersonasContext: async (personaIds) => {
      const { personas } = await auth.getPersonasContext({ personaIds });
      return personas
        .filter((persona) => persona.found)
        .map((persona) => ({
          personaId: persona.personaId,
          userId: persona.userId,
          email: persona.email,
          fullName: persona.fullName,
          active: persona.active,
          ciudadId: persona.ciudadId,
        }));
    },
  });

  app.decorate('security', security);
  app.decorate('cache', cache);
  app.decorate('auth', auth);
  app.decorate('jwtVerifier', jwtVerifier);

  void app.register(routes, { db: options.db, jwtVerifier, executeAction });

  void app.register(wsRoutes, {
    db: options.db,
    auth,
    cache,
    jwtVerifier,
    logger: options.logger,
    bus: eventBus,
  });

  return app;
};

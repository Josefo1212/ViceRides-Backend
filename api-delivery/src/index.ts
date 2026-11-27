import type { Db } from 'mongodb';
import { pathToFileURL } from 'node:url';
import { buildApp, type AppOptions } from './app.js';
import { createConnection } from './config/database.js';
import { loadConfig, type Config } from './config/env.js';
import { createDatabase, type Database } from './database/Database.js';
import { createAuthClient, type AuthClient } from './grpc/AuthClient.js';
import { createCacheClient, type CacheClient } from './grpc/CacheClient.js';
import { createLogger, type Logger } from './lib/logger.js';
import { ensureIndexes } from './lib/schemaVersion.js';
import { SERVICE_NAME } from './lib/service.js';
import type { Readiness } from './routes/health.js';
import { createSecurity, type Security } from './security/Security.js';
import { createJwtVerifier, type JwtVerifier } from './services/JwtVerifier.js';

/** Vista mínima del servidor HTTP que necesita el arranque y el apagado. */
export interface ServerLike {
  listen(options: { host: string; port: number }): Promise<unknown>;
  close(): Promise<unknown>;
}

export interface BootstrapDeps {
  readonly config: Config;
  readonly db: Database;
  readonly logger: Logger;
  readonly auth: AuthClient;
  readonly cache: CacheClient;
  readonly security?: Security;
  readonly buildApp: (options: AppOptions) => ServerLike;
  readonly ensureIndexes?: (db: Db) => Promise<void>;
  readonly createVerifier?: (options: {
    issuer: string;
    audience: string;
    authClient: AuthClient;
  }) => Promise<JwtVerifier>;
  readonly exit?: (code: number) => void;
}

export interface RunningServer {
  readonly app: ServerLike;
  readonly readiness: Readiness;
  close(): Promise<void>;
  onSignal(signal: NodeJS.Signals): Promise<void>;
}

interface ShutdownDeps {
  readonly app: ServerLike;
  readonly db: Database;
  readonly channels: readonly { close(): void }[];
  readonly grpc?: { stop(): Promise<void> };
  readonly logger: Logger;
  readonly exit: (code: number) => void;
}

/** Servidor gRPC opcional: las pruebas de arranque pueden usar un HTTP falso. */
type AppConGrpc = ServerLike & {
  grpcServer?: { start(): Promise<number>; stop(): Promise<void> };
};

/**
 * Apagado ordenado e idempotente: HTTP → canales gRPC → Mongo. El primer
 * `close()` ejecuta la secuencia; los siguientes devuelven el mismo resultado
 * sin repetirla. Las señales terminan con código 0 solo tras cerrar todo.
 */
export const createShutdown = (deps: ShutdownDeps) => {
  let closing: Promise<void> | undefined;
  let exited = false;

  const doClose = async (): Promise<void> => {
    await deps.app.close();
    await deps.grpc?.stop();
    for (const channel of deps.channels) channel.close();
    await deps.db.close();
  };

  const close = (): Promise<void> => {
    if (closing !== undefined)
      return closing.then(
        () => undefined,
        () => undefined,
      );
    closing = doClose();
    return closing;
  };

  return {
    close,
    onSignal: async (signal: NodeJS.Signals): Promise<void> => {
      await close();
      deps.logger.info({ signal }, 'apagado completado');
      if (!exited) {
        exited = true;
        deps.exit(0);
      }
    },
  };
};

/**
 * Arranque fail-fast (Q2): cualquier fallo antes de `listen()` termina con
 * código ≠ 0. El orden es configuración → MongoDB → índices → JWKS → BO → app
 * → listen. `readiness` solo se activa después de `listen()` (AC-003/AC-004).
 */
export const startServer = async (deps: BootstrapDeps): Promise<RunningServer> => {
  const { config, db, logger } = deps;
  try {
    await db.connect();
    await db.ping();
    await (deps.ensureIndexes ?? ensureIndexes)(db.db());

    // Sondeo explícito de JWKS: sin claves públicas no se sirve tráfico.
    await deps.auth.getJwks();
    const jwtVerifier = deps.createVerifier
      ? await deps.createVerifier({
          issuer: config.JWT_ISSUER,
          audience: config.JWT_AUDIENCE,
          authClient: deps.auth,
        })
      : await createJwtVerifier({
          issuer: config.JWT_ISSUER,
          audience: config.JWT_AUDIENCE,
          authClient: deps.auth,
        });

    const security = deps.security ?? createSecurity({ db });
    security.refreshBo();
    const readiness: Readiness = { ready: false };
    const app = deps.buildApp({
      config,
      db,
      logger,
      auth: deps.auth,
      cache: deps.cache,
      security,
      jwtVerifier,
      readiness,
    });

    await app.listen({ host: config.HOST, port: config.PORT });
    const appConGrpc = app as AppConGrpc;
    await appConGrpc.grpcServer?.start();
    readiness.ready = true;

    const shutdown = createShutdown({
      app,
      db,
      grpc: appConGrpc.grpcServer,
      channels: [deps.auth, deps.cache],
      logger,
      exit:
        deps.exit ??
        ((code: number) => {
          process.exitCode = code;
        }),
    });

    return { app, readiness, close: shutdown.close, onSignal: shutdown.onSignal };
  } catch (error) {
    logger.error({ err: error }, 'arranque abortado');
    try {
      await db.close();
    } catch {
      // Se preserva el error original: el cierre de emergencia es best-effort.
    }
    throw error;
  }
};

/** `true` solo cuando este módulo es el entrypoint (no al importarlo en pruebas). */
const esEntrypoint = (): boolean => {
  const entrada = process.argv[1];
  return entrada !== undefined && import.meta.url === pathToFileURL(entrada).href;
};

const main = async (): Promise<void> => {
  let logger = createLogger({ level: 'info', serviceName: SERVICE_NAME });
  try {
    const config = loadConfig();
    logger = createLogger({ level: config.LOG_LEVEL, serviceName: config.SERVICE_NAME });

    const db = createDatabase(createConnection(config));
    const auth = createAuthClient({
      address: config.AUTH_GRPC_ADDRESS,
      timeoutMs: config.AUTH_GRPC_TIMEOUT_MS,
    });
    const cache = createCacheClient({
      address: config.CACHE_GRPC_ADDRESS,
      timeoutMs: config.CACHE_GRPC_TIMEOUT_MS,
    });
    const running = await startServer({
      config,
      db,
      logger,
      auth,
      cache,
      buildApp,
      exit: (code: number) => {
        process.exitCode = code;
      },
    });

    const onSignal = (signal: NodeJS.Signals): void => {
      void running.onSignal(signal).catch((error: unknown) => {
        logger.error({ err: error, signal }, 'error durante el apagado');
        process.exitCode = 1;
      });
    };
    process.once('SIGTERM', () => onSignal('SIGTERM'));
    process.once('SIGINT', () => onSignal('SIGINT'));
    logger.info({ host: config.HOST, port: config.PORT }, 'servicio iniciado');
  } catch (error) {
    logger.error({ err: error }, 'arranque abortado');
    process.exitCode = 1;
  }
};

if (esEntrypoint()) void main();

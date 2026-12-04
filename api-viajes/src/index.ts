import { buildApp } from './app.js';
import { createPool } from './config/database.js';
import { ConfigError, loadConfig, type Config } from './config/env.js';
import { Database } from './database/Database.js';
import { createLogger } from './lib/logger.js';

/**
 * Arranque de `api-viajes` (FR-020, Art. 7.2, 7.5).
 *
 * Orden: `loadConfig` (fail-fast) → `Database` → `buildApp` → `refreshBo()` →
 * `jwtVerifier.load()` (Q3: si el JWKS no carga, se cierra todo y `exit(1)`) →
 * `listen`. `SIGTERM`/`SIGINT` cierran HTTP, el servidor gRPC propio, los
 * canales gRPC y el pool, y salen con `0`. No hay par de claves propio.
 */
const bootstrap = async (): Promise<void> => {
  let config: Config;
  try {
    config = loadConfig();
  } catch (error) {
    if (error instanceof ConfigError) {
      // Se nombra la variable problemática, nunca su valor (FR-002).
      console.error(`[api-viajes] ${error.message}`);
      process.exit(1);
    }
    throw error;
  }

  const logger = createLogger({ level: config.LOG_LEVEL, serviceName: config.SERVICE_NAME });
  const db = new Database(createPool(config));
  const app = buildApp({ config, db, logger });

  // Motor de reflexión antes de escuchar (Art. 4.5). El RBAC y las revocaciones
  // viven en `cache-service`, así que no se cargan cachés aquí.
  try {
    app.security.refreshBo();
  } catch (error) {
    logger.error({ err: error }, 'no se pudo cargar el motor de seguridad');
    await app.close();
    await app.grpcServer.stop();
    app.cache.close();
    app.auth.close();
    await db.close();
    process.exit(1);
  }

  const shutdown = async (signal: NodeJS.Signals): Promise<void> => {
    logger.info({ signal }, 'apagando servicio');
    try {
      await app.grpcServer.stop();
      await app.close();
      app.cache.close();
      app.auth.close();
      await db.close();
      process.exit(0);
    } catch (error) {
      logger.error({ err: error }, 'error durante el apagado');
      process.exit(1);
    }
  };

  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));

  // JWKS es requerido para verificar JWT. En dev los servicios pueden arrancar
  // fuera de orden; reintentamos antes de fallar para evitar caídas por carrera.
  const jwksRetries = 15;
  const jwksDelayMs = 2000;
  let jwksLoaded = false;
  for (let attempt = 1; attempt <= jwksRetries; attempt += 1) {
    try {
      await app.jwtVerifier.load();
      jwksLoaded = true;
      break;
    } catch (error) {
      const last = attempt === jwksRetries;
      logger[last ? 'error' : 'warn'](
        { err: error, attempt, jwksRetries },
        last
          ? 'no se pudo cargar el JWKS de auth-service'
          : 'JWKS no disponible, reintentando',
      );
      if (!last) await new Promise((resolve) => setTimeout(resolve, jwksDelayMs));
    }
  }
  if (!jwksLoaded) {
    await app.close();
    await app.grpcServer.stop();
    app.cache.close();
    app.auth.close();
    await db.close();
    process.exit(1);
  }

  try {
    const grpcPort = await app.grpcServer.start();
    logger.info({ port: grpcPort }, 'servidor gRPC de viajes listo');
  } catch (error) {
    logger.error({ err: error }, 'no se pudo iniciar el servidor gRPC');
    await app.close();
    app.cache.close();
    app.auth.close();
    await db.close();
    process.exit(1);
  }

  try {
    const address = await app.listen({ host: config.HOST, port: config.PORT });
    logger.info({ address }, 'api-viajes escuchando');
  } catch (error) {
    logger.error({ err: error }, 'no se pudo iniciar el servidor');
    await app.close();
    await app.grpcServer.stop();
    app.cache.close();
    app.auth.close();
    await db.close();
    process.exit(1);
  }
};

void bootstrap();

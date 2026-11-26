import { buildApp } from './app.js';
import { createPool } from './config/database.js';
import { ConfigError, loadConfig, type Config } from './config/env.js';
import { Database } from './database/Database.js';
import { createLogger } from './lib/logger.js';

const bootstrap = async (): Promise<void> => {
  let config: Config;
  try {
    config = loadConfig();
  } catch (error) {
    if (error instanceof ConfigError) {
      // Se nombra la variable problemática, nunca su valor (AC-002).
      console.error(`[auth-service] ${error.message}`);
      process.exit(1);
    }
    throw error;
  }

  const logger = createLogger({ level: config.LOG_LEVEL, serviceName: config.SERVICE_NAME });
  const db = new Database(createPool(config));
  const app = buildApp({ config, db, logger });

  // Motor de reflexión antes de escuchar (FR-001). El RBAC y las revocaciones
  // viven en cache-service (005), así que no se cargan cachés aquí.
  try {
    app.security.refreshBo();
  } catch (error) {
    logger.error({ err: error }, 'no se pudo cargar el motor de seguridad');
    await app.close();
    await db.close();
    process.exit(1);
  }

  const shutdown = async (signal: NodeJS.Signals): Promise<void> => {
    logger.info({ signal }, 'apagando servicio');
    try {
      await app.grpcServer.stop();
      await app.close();
      app.cache.close();
      await db.close();
      process.exit(0);
    } catch (error) {
      logger.error({ err: error }, 'error durante el apagado');
      process.exit(1);
    }
  };

  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));

  try {
    const grpcPort = await app.grpcServer.start();
    logger.info({ port: grpcPort }, 'servidor gRPC listo');
  } catch (error) {
    logger.error({ err: error }, 'no se pudo iniciar el servidor gRPC');
    await app.close();
    app.cache.close();
    await db.close();
    process.exit(1);
  }

  try {
    const address = await app.listen({ host: config.HOST, port: config.PORT });
    logger.info({ address }, 'auth-service escuchando');
  } catch (error) {
    logger.error({ err: error }, 'no se pudo iniciar el servidor');
    process.exit(1);
  }
};

void bootstrap();

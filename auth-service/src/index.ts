import { buildApp } from './app.js';
import { ConfigError, loadConfig, type Config } from './config/env.js';
import { Database } from './database/Database.js';
import { schemaFor } from './dtos/actions.js';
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
  const db = new Database(config);
  const app = buildApp({ config, db, logger });

  // Motor de reflexión y cachés RBAC antes de escuchar (FR-001, FR-003, FR-004).
  try {
    app.security.refreshBo();
    await app.security.loadCaches();
  } catch (error) {
    logger.error({ err: error }, 'no se pudo cargar el motor de seguridad');
    await app.close();
    await db.close();
    process.exit(1);
  }
  for (const action of app.security.actionMap.keys()) {
    if (schemaFor(action) === undefined) {
      logger.warn({ action }, 'action sin esquema Zod registrado: no se ejecutará');
    }
  }

  const shutdown = async (signal: NodeJS.Signals): Promise<void> => {
    logger.info({ signal }, 'apagando servicio');
    try {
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
    const address = await app.listen({ host: config.HOST, port: config.PORT });
    logger.info({ address }, 'auth-service escuchando');
  } catch (error) {
    logger.error({ err: error }, 'no se pudo iniciar el servidor');
    process.exit(1);
  }
};

void bootstrap();

import { buildApp } from './app.js';
import { ConfigError, loadConfig, type Config } from './config/env.js';
import { Database } from './database/Database.js';
import { createLogger } from './lib/logger.js';

const bootstrap = (): void => {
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

  const shutdown = async (signal: NodeJS.Signals): Promise<void> => {
    logger.info({ signal }, 'apagando servicio');
    try {
      await app.close();
      await db.close();
      process.exit(0);
    } catch (error) {
      logger.error({ err: error }, 'error durante el apagado');
      process.exit(1);
    }
  };

  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));

  app
    .listen({ host: config.HOST, port: config.PORT })
    .then((address) => {
      logger.info({ address }, 'auth-service escuchando');
    })
    .catch((error: unknown) => {
      logger.error({ err: error }, 'no se pudo iniciar el servidor');
      process.exit(1);
    });
};

bootstrap();

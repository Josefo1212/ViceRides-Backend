import { ConfigError, loadConfig } from './config/env.js';
import { createClients } from './grpc/clients.js';
import { createLogger } from './lib/logger.js';
import { buildServer } from './server.js';

/** Arranque del traductor: configuracion fail-fast y apagado ordenado. */
const bootstrap = async (): Promise<void> => {
  let config;
  try {
    config = loadConfig();
  } catch (error) {
    if (error instanceof ConfigError) {
      console.error('[gateway-translator] ' + error.message);
      process.exit(1);
    }
    throw error;
  }

  const logger = createLogger(config.LOG_LEVEL);
  const clients = createClients(config);
  const server = buildServer({ config, clients, logger });

  const shutdown = async (signal: NodeJS.Signals): Promise<void> => {
    logger.info({ signal }, 'apagando traductor');
    try {
      await server.stop();
      clients.close();
      process.exit(0);
    } catch (error) {
      logger.error({ err: error }, 'error durante el apagado');
      clients.close();
      process.exit(1);
    }
  };

  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));

  try {
    const address = await server.start();
    logger.info({ address }, 'traductor HTTP→gRPC escuchando');
  } catch (error) {
    logger.error({ err: error }, 'no se pudo iniciar el traductor');
    clients.close();
    process.exit(1);
  }
};

void bootstrap();

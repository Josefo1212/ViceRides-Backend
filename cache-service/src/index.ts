import { fileURLToPath } from 'node:url';
import { buildApp } from './app.js';
import { CacheStore } from './cache/CacheStore.js';
import { buildSnapshot, loadQueryCatalog } from './cache/loader.js';
import { ConfigError, loadConfig, type Config } from './config/env.js';
import { Database } from './database/Database.js';
import { createLogger } from './lib/logger.js';
import { createCacheRefresher, type CacheRefresher } from './services/CacheRefresher.js';

// En desarrollo resuelve a `src/`; en el build, `scripts/copy-assets.mjs` copia
// el catálogo a `dist/` con la misma ruta relativa.
const QUERIES_PATH = fileURLToPath(new URL('./cache/queries.yaml', import.meta.url));

const bootstrap = async (): Promise<void> => {
  let config: Config;
  try {
    config = loadConfig();
  } catch (error) {
    if (error instanceof ConfigError) {
      // Se nombra la variable problemática, nunca su valor (AC-002).
      console.error(`[cache-service] ${error.message}`);
      process.exit(1);
    }
    throw error;
  }

  const logger = createLogger({ level: config.LOG_LEVEL, serviceName: config.SERVICE_NAME });
  const db = new Database(config);
  const queries = loadQueryCatalog(QUERIES_PATH);
  const store = new CacheStore();

  // Primera carga del RBAC **antes** de escuchar. Si falla, falla rápido
  // (exit ≠ 0) y no queda escuchando (FR-009, AC-014).
  try {
    store.replace(await buildSnapshot(db, queries));
  } catch (error) {
    logger.error({ err: error }, 'no se pudo cargar el RBAC en el arranque');
    await db.close();
    process.exit(1);
  }

  const app = buildApp({ store, logger });
  const refresher: CacheRefresher = createCacheRefresher({
    store,
    db,
    queries,
    intervalSeconds: config.CACHE_REFRESH_SECONDS,
    logger,
  });
  refresher.start();

  const shutdown = async (signal: NodeJS.Signals): Promise<void> => {
    logger.info({ signal }, 'apagando servicio');
    try {
      refresher.stop();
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

  try {
    const address = await app.listen({ host: config.HOST, port: config.PORT });
    logger.info({ address }, 'cache-service escuchando');
  } catch (error) {
    logger.error({ err: error }, 'no se pudo iniciar el servidor');
    await db.close();
    process.exit(1);
  }
};

void bootstrap();

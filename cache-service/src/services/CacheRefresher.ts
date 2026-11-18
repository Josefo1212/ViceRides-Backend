import type { CacheStore } from '../cache/CacheStore.js';
import { buildSnapshot, type QueryCatalog } from '../cache/loader.js';
import type { Database } from '../database/Database.js';
import type { Logger } from '../lib/logger.js';

export interface CacheRefresherDeps {
  readonly store: CacheStore;
  readonly db: Database;
  readonly queries: QueryCatalog;
  /** Intervalo de recarga en segundos; `0` desactiva la recarga periódica. */
  readonly intervalSeconds: number;
  readonly logger: Logger;
}

export interface CacheRefresher {
  /** Programa la recarga periódica (si `intervalSeconds > 0`). */
  start(): void;
  /** Detiene la recarga periódica (apagado ordenado). */
  stop(): void;
  /** Reconstruye los mapas ahora; ante fallo conserva los previos (FR-010). */
  refreshNow(): Promise<void>;
}

/**
 * Recarga periódica del RBAC (FR-010, FR-013). Ante un fallo **no** sustituye
 * los mapas: registra el error y conserva el último *snapshot* bueno. `031`
 * reutiliza `refreshNow` para el RPC `ReloadPermissions`.
 */
export const createCacheRefresher = (deps: CacheRefresherDeps): CacheRefresher => {
  let timer: NodeJS.Timeout | undefined;

  const refreshNow = async (): Promise<void> => {
    try {
      const next = await buildSnapshot(deps.db, deps.queries);
      deps.store.replace(next);
    } catch (error) {
      deps.logger.error(
        { err: error },
        'fallo al recargar el RBAC; se conservan los mapas previos',
      );
    }
  };

  const start = (): void => {
    if (deps.intervalSeconds <= 0 || timer !== undefined) return;
    timer = setInterval(() => {
      void refreshNow();
    }, deps.intervalSeconds * 1000);
  };

  const stop = (): void => {
    if (timer !== undefined) {
      clearInterval(timer);
      timer = undefined;
    }
  };

  return { start, stop, refreshNow };
};

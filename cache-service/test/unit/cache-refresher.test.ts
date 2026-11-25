import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CacheStore } from '../../src/cache/CacheStore.js';
import { loadQueryCatalog, type CacheSnapshot } from '../../src/cache/loader.js';
import type { Database } from '../../src/database/Database.js';
import { createLogger } from '../../src/lib/logger.js';
import { createCacheRefresher } from '../../src/services/CacheRefresher.js';

const QUERIES_PATH = fileURLToPath(new URL('../../src/cache/queries.yaml', import.meta.url));
const queries = loadQueryCatalog(QUERIES_PATH);

const actionRows = {
  rows: [{ action: 'GET_MY_PROFILE', subsistema: 'Security', clase: 'Perfil', metodo: 'miPerfil' }],
};
const permissionRows = {
  rows: [{ subsistema: 'Security', clase: 'Perfil', metodo: 'miPerfil', perfil_id: 3 }],
};

const fakeDb = (impl?: () => Promise<never>): Database =>
  ({
    query: vi.fn(async (sql: string) => {
      if (impl !== undefined) await impl();
      return sql.includes('permiso_metodo') ? permissionRows : actionRows;
    }),
  }) as unknown as Database;

describe('services/CacheRefresher', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('AC-008: el intervalo reconstruye los mapas', async () => {
    const store = new CacheStore();
    const db = fakeDb();
    const refresher = createCacheRefresher({
      store,
      db,
      queries,
      intervalSeconds: 5,
      logger: createLogger({ level: 'silent', serviceName: 'test' }),
    });

    refresher.start();
    expect(store.isReady).toBe(false);

    await vi.advanceTimersByTimeAsync(5_000);
    expect(store.isReady).toBe(true);
    expect(store.actionMap.has('GET_MY_PROFILE')).toBe(true);
    expect(store.permissionMethodMap.has('Security_Perfil_miPerfil_3')).toBe(true);
    refresher.stop();
  });

  it('AC-008: ante fallo conserva los mapas previos y registra el error', async () => {
    const store = new CacheStore();
    const previo: CacheSnapshot = {
      actionMap: new Map([['VIEJO', { subsistema: 'S', clase: 'C', metodo: 'm' }]]),
      permissionMethodMap: new Map(),
    };
    store.replace(previo);

    const logger = createLogger({ level: 'silent', serviceName: 'test' });
    const errorSpy = vi.spyOn(logger, 'error');
    const db = fakeDb(() => Promise.reject(new Error('Neon caído')));

    const refresher = createCacheRefresher({ store, db, queries, intervalSeconds: 5, logger });
    await refresher.refreshNow();

    expect(store.snapshot()).toBe(previo);
    expect(errorSpy).toHaveBeenCalledOnce();
  });

  it('AC-008: intervalSeconds=0 no programa recarga', async () => {
    const store = new CacheStore();
    const db = fakeDb();
    const refresher = createCacheRefresher({
      store,
      db,
      queries,
      intervalSeconds: 0,
      logger: createLogger({ level: 'silent', serviceName: 'test' }),
    });

    refresher.start();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(store.isReady).toBe(false);
    expect(db.query).not.toHaveBeenCalled();
  });

  it('AC-010: stop() cancela la recarga', async () => {
    const store = new CacheStore();
    const db = fakeDb();
    const refresher = createCacheRefresher({
      store,
      db,
      queries,
      intervalSeconds: 5,
      logger: createLogger({ level: 'silent', serviceName: 'test' }),
    });

    refresher.start();
    await vi.advanceTimersByTimeAsync(5_000);
    const llamadas = (db.query as ReturnType<typeof vi.fn>).mock.calls.length;

    refresher.stop();
    await vi.advanceTimersByTimeAsync(15_000);
    expect((db.query as ReturnType<typeof vi.fn>).mock.calls.length).toBe(llamadas);
  });

  it('AC-010: reload() hace el swap y devuelve el snapshot', async () => {
    const store = new CacheStore();
    const refresher = createCacheRefresher({
      store,
      db: fakeDb(),
      queries,
      intervalSeconds: 0,
      logger: createLogger({ level: 'silent', serviceName: 'test' }),
    });

    const snapshot = await refresher.reload();
    expect(store.snapshot()).toBe(snapshot);
    expect(snapshot.actionMap.has('GET_MY_PROFILE')).toBe(true);
    expect(snapshot.permissionMethodMap.has('Security_Perfil_miPerfil_3')).toBe(true);
  });

  it('AC-010: reload() propaga el fallo y conserva los mapas previos', async () => {
    const store = new CacheStore();
    const previo: CacheSnapshot = {
      actionMap: new Map([['VIEJO', { subsistema: 'S', clase: 'C', metodo: 'm' }]]),
      permissionMethodMap: new Map(),
    };
    store.replace(previo);

    const refresher = createCacheRefresher({
      store,
      db: fakeDb(() => Promise.reject(new Error('Neon caído'))),
      queries,
      intervalSeconds: 0,
      logger: createLogger({ level: 'silent', serviceName: 'test' }),
    });

    await expect(refresher.reload()).rejects.toThrow('Neon caído');
    expect(store.snapshot()).toBe(previo);
  });
});

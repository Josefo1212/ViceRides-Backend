import { describe, expect, it } from 'vitest';
import { buildApp } from '../../src/app.js';
import { CacheStore } from '../../src/cache/CacheStore.js';
import type { CacheSnapshot } from '../../src/cache/loader.js';
import { createLogger } from '../../src/lib/logger.js';

const logger = createLogger({ level: 'silent', serviceName: 'cache-service-test' });

const snapshot: CacheSnapshot = {
  actionMap: new Map([
    ['GET_MY_PROFILE', { subsistema: 'Security', clase: 'Perfil', metodo: 'miPerfil' }],
  ]),
  permissionMethodMap: new Map([['Security_Perfil_miPerfil_3', true]]),
};

describe('routes/health', () => {
  it('AC-003: /healthz responde 200 sin consultar la BD', async () => {
    const app = buildApp({ store: new CacheStore(), logger });
    const response = await app.inject({ method: 'GET', url: '/healthz' });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ status: 'ok' });
    await app.close();
  });

  it('AC-004: /readyz responde 503 antes de la primera carga y 200 después', async () => {
    const store = new CacheStore();
    const app = buildApp({ store, logger });

    const antes = await app.inject({ method: 'GET', url: '/readyz' });
    expect(antes.statusCode).toBe(503);

    store.replace(snapshot);

    const despues = await app.inject({ method: 'GET', url: '/readyz' });
    expect(despues.statusCode).toBe(200);
    expect(despues.json()).toEqual({ status: 'ready' });
    await app.close();
  });

  it('AC-011: el error de /readyz es application/problem+json con code estable', async () => {
    const app = buildApp({ store: new CacheStore(), logger });
    const response = await app.inject({ method: 'GET', url: '/readyz' });

    expect(response.headers['content-type']).toContain('application/problem+json');
    expect(response.json()).toMatchObject({
      type: 'about:blank',
      status: 503,
      code: 'CACHE_NOT_READY',
    });
    await app.close();
  });

  it('AC-011: una ruta desconocida es problem+json 404', async () => {
    const app = buildApp({ store: new CacheStore(), logger });
    const response = await app.inject({ method: 'GET', url: '/no-existe' });

    expect(response.statusCode).toBe(404);
    expect(response.json()).toMatchObject({ status: 404, code: 'NOT_FOUND' });
    await app.close();
  });

  it('FR-012: adopta el x-request-id entrante', async () => {
    const app = buildApp({ store: new CacheStore(), logger });
    const response = await app.inject({
      method: 'GET',
      url: '/readyz',
      headers: { 'x-request-id': 'req-123' },
    });

    expect(response.json()).toMatchObject({ instance: 'req-123' });
    await app.close();
  });
});

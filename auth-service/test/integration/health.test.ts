import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../../src/app.js';
import { loadConfig } from '../../src/config/env.js';
import { Database } from '../../src/database/Database.js';
import { createLogger } from '../../src/lib/logger.js';

/**
 * Pruebas de integración de salud. Corren contra la BD de desarrollo (Neon);
 * requieren `DATABASE_URL` en `.env` (ADR-0001, sin Testcontainers).
 */
describe('salud (integración)', () => {
  let db: Database;
  let app: ReturnType<typeof buildApp>;

  beforeAll(() => {
    const config = loadConfig();
    db = new Database(config);
    app = buildApp({
      config,
      db,
      logger: createLogger({ level: 'silent', serviceName: 'auth-service-test' }),
    });
  });

  afterAll(async () => {
    await app.close();
    await db.close();
  });

  it('AC-003: GET /healthz responde 200 sin consultar la BD', async () => {
    const response = await app.inject({ method: 'GET', url: '/healthz' });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ status: 'ok' });
  });

  it('AC-004: GET /readyz responde 200 con la BD accesible', async () => {
    const response = await app.inject({ method: 'GET', url: '/readyz' });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ status: 'ready' });
  });

  it('AC-007: una ruta inexistente responde application/problem+json', async () => {
    const response = await app.inject({ method: 'GET', url: '/ruta-inexistente' });
    expect(response.statusCode).toBe(404);
    expect(response.headers['content-type']).toContain('application/problem+json');
    const body = response.json();
    expect(body.status).toBe(404);
    expect(body.code).toBe('NOT_FOUND');
  });
});

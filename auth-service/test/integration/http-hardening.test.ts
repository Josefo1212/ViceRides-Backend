import { randomUUID } from 'node:crypto';
import { pino, type Logger } from 'pino';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../../src/app.js';
import { loadConfig } from '../../src/config/env.js';
import { Database } from '../../src/database/Database.js';
import { createAuditPort, setAuditPort } from '../../src/lib/audit.js';
import { createLogger } from '../../src/lib/logger.js';
import { createFakeCacheClient, type FakeCacheClient } from '../support/cache.js';
import { provisionFixtures, type AuthFixtures } from './support/auth-fixtures.js';
import { esperarFilasDeAuditoria } from './support/auditoria.js';

/**
 * Integración del endurecimiento HTTP contra la BD de desarrollo (Neon), sin
 * contenedores (ADR-0001). Usa un doble en memoria de `cache-service` (no se
 * ejerce RBAC aquí).
 */
describe('endurecimiento HTTP (integración)', () => {
  let db: Database;
  let app: ReturnType<typeof buildApp>;
  let cache: FakeCacheClient;
  let fixtures: AuthFixtures;
  let config: ReturnType<typeof loadConfig>;
  const emails: string[] = [];
  const requestIds: string[] = [];

  const nuevoRequestId = (): string => {
    const id = `req-${randomUUID()}`;
    requestIds.push(id);
    return id;
  };

  beforeAll(async () => {
    process.env.ARGON2_MEMORY_KIB = '1024';
    process.env.ARGON2_TIME_COST = '1';
    process.env.ARGON2_PARALLELISM = '1';
    config = loadConfig();
    db = new Database(config);
    fixtures = await provisionFixtures(db);
    cache = createFakeCacheClient();
    app = buildApp({
      config,
      db,
      logger: createLogger({ level: 'silent', serviceName: 'auth-test' }),
      cache,
    });
  });

  afterAll(async () => {
    await app.close();
    if (requestIds.length > 0) {
      await db.query('DELETE FROM auditoria WHERE request_id = ANY($1::text[])', [requestIds]);
    }
    await fixtures.cleanup(emails);
    await db.close();
  });

  const registrar = async () => {
    const email = `hard-${randomUUID()}@example.com`;
    const username = `hard${randomUUID().slice(0, 8)}`;
    emails.push(email);
    const response = await app.inject({
      method: 'POST',
      url: '/register',
      payload: {
        idCard: `V${randomUUID().slice(0, 8)}`,
        firstName: 'Ana',
        lastName: 'Pérez',
        email,
        phone: '+584121234567',
        cityId: fixtures.ciudadId,
        username,
        password: 'Secreta123',
      },
    });
    expect(response.statusCode).toBe(201);
    return { email, username, password: 'Secreta123' };
  };

  it('AC-007: un cuerpo mayor que bodyLimit responde 413 y el servicio sigue vivo', async () => {
    const grande = 'a'.repeat(config.HTTP_BODY_LIMIT_BYTES + 1_024);
    const response = await app.inject({
      method: 'POST',
      url: '/login',
      payload: { identifier: grande, password: grande },
    });
    expect(response.statusCode).toBe(413);

    const salud = await app.inject({ method: 'GET', url: '/healthz' });
    expect(salud.statusCode).toBe(200);
  });

  it('AC-009: con trustProxy activo, X-Forwarded-For es la IP real (y la auditada)', async () => {
    const requestId = nuevoRequestId();
    const response = await app.inject({
      method: 'POST',
      url: '/login',
      headers: { 'x-forwarded-for': '203.0.113.9', 'x-request-id': requestId },
      payload: { identifier: `nadie-${randomUUID()}`, password: 'x' },
    });
    expect(response.statusCode).toBe(401);

    const [fila] = await esperarFilasDeAuditoria(db, requestId);
    expect(fila).toMatchObject({ evento: 'AUTH_LOGIN_FAILED', ip: '203.0.113.9' });
  });

  it('AC-010: el JWKS responde Cache-Control y el mismo documento', async () => {
    const response = await app.inject({ method: 'GET', url: '/.well-known/jwks.json' });
    expect(response.statusCode).toBe(200);
    expect(response.headers['cache-control']).toBe(
      `public, max-age=${config.ACCESS_TOKEN_TTL_MIN * 60}`,
    );

    const body = response.json();
    expect(body.keys).toHaveLength(1);
    expect(body.keys[0]).toMatchObject({ kty: 'OKP', crv: 'Ed25519', alg: 'EdDSA' });
  });

  it('AC-012: un sumidero de auditoría que falla no altera la respuesta del login', async () => {
    const logs: string[] = [];
    const loggerPort: Logger = pino(
      { level: 'trace' },
      { write: (line: string) => void logs.push(line) },
    );
    // Sustituye el adaptador real por uno cuyo sumidero siempre falla (FR-006, FR-017).
    setAuditPort(
      createAuditPort({
        logger: loggerPort,
        sink: { registrar: async () => Promise.reject(new Error('auditoria caida')) },
      }),
    );
    try {
      const creado = await registrar();
      const ok = await app.inject({
        method: 'POST',
        url: '/login',
        payload: { identifier: creado.username, password: creado.password },
      });
      expect(ok.statusCode).toBe(200);

      const fail = await app.inject({
        method: 'POST',
        url: '/login',
        payload: { identifier: creado.username, password: 'incorrecta' },
      });
      expect(fail.statusCode).toBe(401);

      // El fallo de persistencia se registra, sin romper la operación.
      expect(logs.join('\n')).toContain('no se pudo persistir el evento de auditoría');
    } finally {
      // Restaura el adaptador real del composition root.
      setAuditPort(
        createAuditPort({
          logger: createLogger({ level: 'silent' }),
          sink: { registrar: async () => {} },
        }),
      );
    }
  });
});

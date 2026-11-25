import { createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../../src/app.js';
import { loadConfig } from '../../src/config/env.js';
import { Database } from '../../src/database/Database.js';
import { createCacheClient, type CacheClient } from '../../src/grpc/CacheClient.js';
import { createLogger } from '../../src/lib/logger.js';
import { permissionKey, startCacheDouble, type CacheDouble } from '../support/cache.js';
import { provisionFixtures, type AuthFixtures } from './support/auth-fixtures.js';
import { esperarFilasDeAuditoria, filasDeAuditoria } from './support/auditoria.js';

const COOKIE = 'vr_refresh';
const ADMIN_TOKEN = 'token-auditoria-it';
const MIGRATION_004_PATH = fileURLToPath(
  new URL('../../db/migrations/004_auditoria.sql', import.meta.url),
);

const sha256 = (value: string): string => createHash('sha256').update(value).digest('hex');

/** Primer `Set-Cookie` de la respuesta (o `undefined`). */
const setCookie = (headers: Record<string, string | string[] | undefined>): string | undefined => {
  const header = headers['set-cookie'];
  return Array.isArray(header) ? header[0] : header;
};

/** Valor del refresh dentro del `Set-Cookie`, o `undefined`. */
const cookieDe = (headers: Record<string, string | string[] | undefined>): string | undefined => {
  const raw = setCookie(headers);
  if (raw === undefined) return undefined;
  const [par] = raw.split(';');
  const [name, ...resto] = (par ?? '').split('=');
  return name === COOKIE ? resto.join('=') : undefined;
};

/**
 * Integración de la auditoría persistida contra la BD de desarrollo (Neon), sin
 * contenedores (ADR-0001). Cada prueba usa su propio `x-request-id` y sus filas
 * se borran por `request_id` en `afterAll` (no se toca historia ajena).
 * Requiere que `004_auditoria.sql` esté aplicada (`pnpm run db:migrate`).
 */
describe('auditoría persistida (integración)', () => {
  let db: Database;
  let app: ReturnType<typeof buildApp>;
  let cache: CacheClient;
  let double: CacheDouble;
  let fixtures: AuthFixtures;
  let maxIntentos: number;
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
    const config = loadConfig();
    maxIntentos = config.AUTH_MAX_INTENTOS;
    db = new Database(config);
    fixtures = await provisionFixtures(db);

    const perfil = await db.query<{ id: number }>(
      'SELECT id FROM perfil WHERE nombre_perfil = $1',
      ['Pasajero'],
    );
    const pasajeroId = perfil.rows[0]!.id;
    const permissions = new Set([permissionKey('Security', 'Perfil', 'miPerfil', pasajeroId)]);
    const actions = new Map([
      ['GET_MY_PROFILE', { subsistema: 'Security', clase: 'Perfil', metodo: 'miPerfil' }],
    ]);
    double = await startCacheDouble({ actions, permissions, adminToken: ADMIN_TOKEN });
    cache = createCacheClient({
      address: double.address,
      adminToken: ADMIN_TOKEN,
      timeoutMs: 2_000,
    });

    app = buildApp({
      config,
      db,
      logger: createLogger({ level: 'silent', serviceName: 'auth-test' }),
      cache,
    });
    app.security.refreshBo();
  });

  afterAll(async () => {
    await app.close();
    cache.close();
    await double.stop();
    if (requestIds.length > 0) {
      await db.query('DELETE FROM auditoria WHERE request_id = ANY($1::text[])', [requestIds]);
    }
    await fixtures.cleanup(emails);
    await db.close();
  });

  const registrar = async (requestId: string) => {
    const email = `aud-${randomUUID()}@example.com`;
    const username = `aud${randomUUID().slice(0, 8)}`;
    const password = 'Secreta123';
    emails.push(email);
    const response = await app.inject({
      method: 'POST',
      url: '/register',
      headers: { 'x-request-id': requestId },
      payload: {
        idCard: `V${randomUUID().slice(0, 8)}`,
        firstName: 'Ana',
        lastName: 'Pérez',
        email,
        phone: '+584121234567',
        cityId: fixtures.ciudadId,
        username,
        password,
      },
    });
    expect(response.statusCode).toBe(201);
    return { userId: response.json().data.userId as string, email, username, password };
  };

  const login = (identifier: string, password: string, requestId: string) =>
    app.inject({
      method: 'POST',
      url: '/login',
      headers: { 'x-request-id': requestId },
      payload: { identifier, password },
    });

  const loginOk = async (creado: { username: string; password: string }): Promise<string> => {
    const response = await login(creado.username, creado.password, nuevoRequestId());
    expect(response.statusCode).toBe(200);
    return response.json().data.accessToken as string;
  };

  it('AC-001: login correcto y fallido dejan AUTH_LOGIN y AUTH_LOGIN_FAILED sin PII', async () => {
    const regId = nuevoRequestId();
    const creado = await registrar(regId);

    const okId = nuevoRequestId();
    const ok = await login(creado.username, creado.password, okId);
    expect(ok.statusCode).toBe(200);

    const failId = nuevoRequestId();
    const fail = await login(creado.username, 'incorrecta', failId);
    expect(fail.statusCode).toBe(401);

    const okRows = await esperarFilasDeAuditoria(db, okId);
    expect(okRows).toHaveLength(1);
    expect(okRows[0]).toMatchObject({
      evento: 'AUTH_LOGIN',
      resultado: 'success',
      usuario_id: creado.userId,
      request_id: okId,
    });
    expect(okRows[0]!.created_at).toBeInstanceOf(Date);

    const failRows = await esperarFilasDeAuditoria(db, failId);
    expect(failRows).toHaveLength(1);
    expect(failRows[0]).toMatchObject({
      evento: 'AUTH_LOGIN_FAILED',
      resultado: 'failure',
      usuario_id: creado.userId,
      actor_hash: sha256(creado.username),
      request_id: failId,
    });
    // Nunca el identificador ni el email en claro (FR-005, Q2).
    const serializado = JSON.stringify(failRows[0]);
    expect(serializado).not.toContain(creado.username);
    expect(serializado).not.toContain(creado.email);

    // El alta también queda auditada, sin PII en claro.
    const regRows = await esperarFilasDeAuditoria(db, regId);
    expect(regRows.map((fila) => fila.evento)).toContain('AUTH_REGISTER');
    expect(JSON.stringify(regRows)).not.toContain(creado.email);
  });

  it('AC-002: cruzar el umbral deja AUTH_LOCKOUT_APPLIED y luego AUTH_ACCOUNT_LOCKED', async () => {
    const creado = await registrar(nuevoRequestId());

    const fallosId = nuevoRequestId();
    for (let intento = 0; intento < maxIntentos; intento += 1) {
      const response = await login(creado.username, 'incorrecta', fallosId);
      expect(response.statusCode).toBe(401);
    }

    const fallos = await esperarFilasDeAuditoria(db, fallosId, maxIntentos + 1);
    const eventos = fallos.map((fila) => fila.evento);
    expect(eventos.filter((evento) => evento === 'AUTH_LOGIN_FAILED')).toHaveLength(maxIntentos);
    expect(eventos).toContain('AUTH_LOCKOUT_APPLIED');

    const lockedId = nuevoRequestId();
    const locked = await login(creado.username, creado.password, lockedId);
    expect(locked.statusCode).toBe(423);
    const lockedRows = await esperarFilasDeAuditoria(db, lockedId);
    expect(lockedRows.map((fila) => fila.evento)).toEqual(['AUTH_ACCOUNT_LOCKED']);
    expect(lockedRows[0]).toMatchObject({ resultado: 'failure', usuario_id: creado.userId });
  });

  it('AC-003: reutilizar un refresh rotado deja AUTH_REFRESH_REUSE', async () => {
    const creado = await registrar(nuevoRequestId());
    const loginRes = await login(creado.username, creado.password, nuevoRequestId());
    const cookie = cookieDe(loginRes.headers) as string;

    const rotacionId = nuevoRequestId();
    const rotacion = await app.inject({
      method: 'POST',
      url: '/refresh',
      headers: { cookie: `${COOKIE}=${cookie}`, 'x-request-id': rotacionId },
    });
    expect(rotacion.statusCode).toBe(200);

    const reuseId = nuevoRequestId();
    const reuse = await app.inject({
      method: 'POST',
      url: '/refresh',
      headers: { cookie: `${COOKIE}=${cookie}`, 'x-request-id': reuseId },
    });
    expect(reuse.statusCode).toBe(401);

    const rotacionRows = await esperarFilasDeAuditoria(db, rotacionId);
    expect(rotacionRows.map((fila) => fila.evento)).toEqual(['AUTH_REFRESH']);

    const reuseRows = await esperarFilasDeAuditoria(db, reuseId);
    expect(reuseRows.map((fila) => fila.evento)).toEqual(['AUTH_REFRESH_REUSE']);
    expect(reuseRows[0]).toMatchObject({ resultado: 'failure', usuario_id: creado.userId });
  });

  it('AC-005/AC-015: una acción permitida deja RBAC_EXECUTE con accion y outcome', async () => {
    const creado = await registrar(nuevoRequestId());
    const token = await loginOk(creado);

    const execId = nuevoRequestId();
    const response = await app.inject({
      method: 'POST',
      url: '/execute',
      headers: { authorization: `Bearer ${token}`, 'x-request-id': execId },
      payload: { action: 'GET_MY_PROFILE', params: {} },
    });
    expect(response.statusCode).toBe(200);

    const rows = await esperarFilasDeAuditoria(db, execId);
    expect(rows.map((fila) => fila.evento)).toEqual(['RBAC_EXECUTE']);
    expect(rows[0]).toMatchObject({
      resultado: 'success',
      accion: 'GET_MY_PROFILE',
      usuario_id: creado.userId,
    });
  });

  it('AC-004/AC-015: una acción denegada deja RBAC_DENIED con motivo y sin token', async () => {
    const creado = await registrar(nuevoRequestId());
    const token = await loginOk(creado);

    const deniedId = nuevoRequestId();
    const response = await app.inject({
      method: 'POST',
      url: '/execute',
      headers: { authorization: `Bearer ${token}`, 'x-request-id': deniedId },
      payload: { action: 'NO_EXISTE', params: {} },
    });
    expect(response.statusCode).toBe(403);

    const rows = await esperarFilasDeAuditoria(db, deniedId);
    expect(rows.map((fila) => fila.evento)).toEqual(['RBAC_DENIED']);
    expect(rows[0]).toMatchObject({
      resultado: 'failure',
      accion: 'NO_EXISTE',
      motivo: 'UNKNOWN_ACTION',
      usuario_id: creado.userId,
    });
    expect(JSON.stringify(rows[0])).not.toContain(token);
  });

  it('AC-014: las filas traen evento/resultado/ip/request_id/created_at y no PII', async () => {
    const creado = await registrar(nuevoRequestId());
    const okId = nuevoRequestId();
    await login(creado.username, creado.password, okId);

    const [fila] = await esperarFilasDeAuditoria(db, okId);
    expect(fila).toMatchObject({
      evento: 'AUTH_LOGIN',
      resultado: 'success',
      usuario_id: creado.userId,
      ip: '127.0.0.1',
      request_id: okId,
    });
    expect(fila!.created_at).toBeInstanceOf(Date);
    expect(JSON.stringify(fila)).not.toContain(creado.email);
  });

  it('AC-016: 004_auditoria.sql es idempotente y deja tabla, índices y subsistema', async () => {
    const sql = readFileSync(MIGRATION_004_PATH, 'utf8');
    // Reejecutar dos veces (ya se aplicó con el runner): no debe fallar.
    await db.query(sql);
    await db.query(sql);

    const tabla = await db.query(
      `SELECT 1 FROM information_schema.tables
       WHERE table_schema = 'public' AND table_name = 'auditoria'`,
    );
    expect(tabla.rowCount).toBe(1);

    const indices = await db.query<{ indexname: string }>(
      `SELECT indexname FROM pg_indexes WHERE schemaname = 'public' AND tablename = 'auditoria'`,
    );
    expect(indices.rows.map((fila) => fila.indexname)).toEqual(
      expect.arrayContaining([
        'ix_auditoria_usuario',
        'ix_auditoria_evento',
        'ix_auditoria_created',
      ]),
    );

    const subsistema = await db.query("SELECT 1 FROM subsistema WHERE nombre = 'Auditoria'");
    expect(subsistema.rowCount).toBe(1);
  });

  it('la tabla es de solo anexado: sin triggers y la fila permanece', async () => {
    const triggers = await db.query(
      `SELECT 1 FROM pg_trigger t
       JOIN pg_class c ON c.oid = t.tgrelid
       WHERE c.relname = 'auditoria' AND NOT t.tgisinternal`,
    );
    expect(triggers.rowCount).toBe(0);

    const creado = await registrar(nuevoRequestId());
    const okId = nuevoRequestId();
    await login(creado.username, creado.password, okId);
    const [fila] = await esperarFilasDeAuditoria(db, okId);
    expect(fila).toBeDefined();
    expect(fila!.evento).toBe('AUTH_LOGIN');
    // La fila sigue ahí (nada la borra ni la modifica automáticamente).
    expect(await filasDeAuditoria(db, okId)).toHaveLength(1);
  });
});

import { spawn, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';
import { decodeJwt } from 'jose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../../src/app.js';
import { loadConfig } from '../../src/config/env.js';
import { Database } from '../../src/database/Database.js';
import { createCacheClient, type CacheClient } from '../../src/grpc/CacheClient.js';
import type { UserContext } from '../../src/lib/context.js';
import { createLogger } from '../../src/lib/logger.js';
import { permissionKey, startCacheDouble, type CacheDouble } from '../support/cache.js';
import { provisionFixtures, type AuthFixtures } from './support/auth-fixtures.js';

const MIGRATION_PATH = fileURLToPath(
  new URL('../../db/migrations/001_security_actions.sql', import.meta.url),
);
const MIGRATION_002_PATH = fileURLToPath(
  new URL('../../db/migrations/002_rbac_admin.sql', import.meta.url),
);
const SERVICE_ROOT = fileURLToPath(new URL('../..', import.meta.url));
const ADMIN_TOKEN = 'token-execute-it';
const ACTION_SIN_ESQUEMA = 'TEMP_NO_SCHEMA';
const PERFILES_CON_PERMISO = [
  'Pasajero',
  'ClienteDelivery',
  'Conductor',
  'Repartidor',
  'Comercio',
  'OperadorFlota',
  'Soporte',
  'Auditor',
  'Superusuario',
];

/** Puerto TCP libre en `127.0.0.1` (para el proceso real de apagado). */
const freePort = (): Promise<number> =>
  new Promise((resolve, reject) => {
    const server = createServer();
    server.unref();
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      if (address === null || typeof address === 'string') {
        reject(new Error('sin puerto asignado'));
        return;
      }
      const { port } = address;
      server.close(() => resolve(port));
    });
  });

/**
 * Integración del camino de ejecución (`POST /execute`) contra la BD de
 * desarrollo (Neon), sin contenedores (ADR-0001). El RBAC ya no vive en
 * `auth-service`: se consume un `cache-service` **real en proceso**
 * (`startCacheDouble`) por gRPC sobre el mismo `cache.proto` (NFR-004).
 */
describe('POST /execute con cache-service por gRPC (integración)', () => {
  let db: Database;
  let app: ReturnType<typeof buildApp>;
  let cache: CacheClient;
  let double: CacheDouble;
  let fixtures: AuthFixtures;
  let perfilSinPermisoId: number;
  const emails: string[] = [];

  /** Asegura el catálogo (aplica las migraciones si no están aplicadas). */
  const ensureCatalog = async (): Promise<void> => {
    const existe = await db.query("SELECT 1 FROM metodo WHERE action = 'GET_MY_PROFILE'");
    if (existe.rowCount === 0) {
      await db.query(readFileSync(MIGRATION_PATH, 'utf8'));
    }
    const rbac = await db.query("SELECT 1 FROM metodo WHERE action = 'LIST_SUBSYSTEMS'");
    if (rbac.rowCount === 0) {
      await db.query(readFileSync(MIGRATION_002_PATH, 'utf8'));
    }
  };

  beforeAll(async () => {
    process.env.ARGON2_MEMORY_KIB = '1024';
    process.env.ARGON2_TIME_COST = '1';
    process.env.ARGON2_PARALLELISM = '1';
    const config = loadConfig();
    db = new Database(config);
    await ensureCatalog();
    fixtures = await provisionFixtures(db);

    const perfiles = await db.query<{ id: number }>(
      `SELECT id FROM perfil WHERE nombre_perfil = ANY($1::text[])`,
      [PERFILES_CON_PERMISO],
    );
    const permissions = new Set(
      perfiles.rows.map((fila) => permissionKey('Security', 'Perfil', 'miPerfil', fila.id)),
    );

    // El doble resuelve la action pública y una action sin esquema Zod (misma
    // ubicación); la autorización depende del perfil, no del esquema.
    const actions = new Map([
      ['GET_MY_PROFILE', { subsistema: 'Security', clase: 'Perfil', metodo: 'miPerfil' }],
      [ACTION_SIN_ESQUEMA, { subsistema: 'Security', clase: 'Perfil', metodo: 'miPerfil' }],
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

    // Perfil temporal sin ningún permiso (para AC-005).
    const perfil = await db.query<{ id: number }>(
      `INSERT INTO perfil (nombre_perfil, descripcion)
       VALUES ($1, 'Perfil temporal sin permisos')
       RETURNING id`,
      [`SinPermiso-${randomUUID().slice(0, 8)}`],
    );
    perfilSinPermisoId = perfil.rows[0]!.id;
  });

  afterAll(async () => {
    await app.close();
    cache.close();
    await double.stop();
    await fixtures.cleanup(emails);
    if (perfilSinPermisoId !== undefined) {
      await db.query('DELETE FROM usuario_perfil WHERE perfil_id = $1', [perfilSinPermisoId]);
      await db.query('DELETE FROM perfil WHERE id = $1', [perfilSinPermisoId]);
    }
    await db.close();
  });

  const registrar = async () => {
    const email = `execute-${randomUUID()}@example.com`;
    const username = `exec${randomUUID().slice(0, 8)}`;
    const password = 'Secreta123';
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
        password,
      },
    });
    expect(response.statusCode).toBe(201);
    return { userId: response.json().data.userId as string, email, username, password };
  };

  const login = async (creado: { username: string; password: string }): Promise<string> => {
    const response = await app.inject({
      method: 'POST',
      url: '/login',
      payload: { identifier: creado.username, password: creado.password },
    });
    expect(response.statusCode).toBe(200);
    return response.json().data.accessToken as string;
  };

  const ejecutar = (
    token: string | undefined,
    payload: unknown,
    headers: Record<string, string> = {},
  ) =>
    app.inject({
      method: 'POST',
      url: '/execute',
      headers: token === undefined ? headers : { ...headers, authorization: `Bearer ${token}` },
      payload,
    });

  it('AC-002: una action permitida responde 200 con los datos del BO', async () => {
    const creado = await registrar();
    const token = await login(creado);
    const response = await ejecutar(token, { action: 'GET_MY_PROFILE', params: {} });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      ok: true,
      data: {
        id: creado.userId,
        email: creado.email,
        username: creado.username,
        profiles: [{ id: expect.any(Number), name: 'Pasajero' }],
      },
    });
    expect(JSON.stringify(response.json())).not.toContain('password');

    // La llamada gRPC viaja con { jti, userId, iat, perfilIds, action } y sin
    // credencial (lectura abierta, Art. 3.7).
    const claims = decodeJwt(token);
    const llamada = double.resolveCalls.at(-1);
    expect(llamada).toMatchObject({
      jti: claims.jti,
      userId: creado.userId,
      iat: claims.iat,
      action: 'GET_MY_PROFILE',
    });
    expect(llamada?.perfilIds.length).toBeGreaterThan(0);
    expect(double.readTokens.at(-1)).toBeUndefined();
  });

  it('AC-003: el descriptor proviene del response de cache-service', async () => {
    const creado = await registrar();
    const token = await login(creado);
    const original = app.security.executeMethod;
    let descriptor: unknown;
    app.security.executeMethod = async (descriptorRecibido, params, userContext) => {
      descriptor = descriptorRecibido;
      return original(descriptorRecibido, params, userContext);
    };
    try {
      const response = await ejecutar(token, { action: 'GET_MY_PROFILE', params: {} });
      expect(response.statusCode).toBe(200);
    } finally {
      app.security.executeMethod = original;
    }
    expect(descriptor).toEqual({
      subsistema: 'Security',
      clase: 'Perfil',
      metodo: 'miPerfil',
    });
  });

  it('AC-011 (base): sin token o con token inválido responde 401', async () => {
    const sinToken = await ejecutar(undefined, { action: 'GET_MY_PROFILE', params: {} });
    expect(sinToken.statusCode).toBe(401);
    expect(sinToken.json().code).toBe('AUTH_TOKEN_INVALID');

    const invalido = await ejecutar('no-es-un-jwt', { action: 'GET_MY_PROFILE', params: {} });
    expect(invalido.statusCode).toBe(401);
    expect(invalido.json().code).toBe('AUTH_TOKEN_INVALID');
  });

  it('AC-004: un jti revocado responde 401 AUTH_TOKEN_INVALID', async () => {
    const creado = await registrar();
    const token = await login(creado);
    const claims = decodeJwt(token);
    await cache.revokeToken({ jti: claims.jti as string, expiresAt: claims.exp as number });

    const response = await ejecutar(token, { action: 'GET_MY_PROFILE', params: {} });
    expect(response.statusCode).toBe(401);
    expect(response.json().code).toBe('AUTH_TOKEN_INVALID');
  });

  it('AC-011: logout revoca en cache-service y el execute posterior responde 401', async () => {
    const creado = await registrar();
    const token = await login(creado);
    const jti = decodeJwt(token).jti as string;

    const logout = await app.inject({
      method: 'POST',
      url: '/logout',
      headers: { authorization: `Bearer ${token}` },
    });
    expect(logout.statusCode).toBe(200);
    expect(double.isRevoked(jti)).toBe(true);

    const response = await ejecutar(token, { action: 'GET_MY_PROFILE', params: {} });
    expect(response.statusCode).toBe(401);
    expect(response.json().code).toBe('AUTH_TOKEN_INVALID');
  });

  it('AC-005: action desconocida o perfil sin permiso responden 403 y el BO no corre', async () => {
    const creado = await registrar();
    const token = await login(creado);

    const original = app.security.executeMethod;
    let ejecuciones = 0;
    app.security.executeMethod = async (...args) => {
      ejecuciones += 1;
      return original(...args);
    };
    try {
      const desconocida = await ejecutar(token, { action: 'NO_EXISTE', params: {} });
      expect(desconocida.statusCode).toBe(403);
      expect(desconocida.json().code).toBe('FORBIDDEN');

      // Usuario con un único perfil sin permisos.
      await db.query('DELETE FROM usuario_perfil WHERE usuario_id = $1', [creado.userId]);
      await db.query('INSERT INTO usuario_perfil (usuario_id, perfil_id) VALUES ($1, $2)', [
        creado.userId,
        perfilSinPermisoId,
      ]);
      const sinPermisoToken = await login(creado);
      const sinPermiso = await ejecutar(sinPermisoToken, { action: 'GET_MY_PROFILE', params: {} });
      expect(sinPermiso.statusCode).toBe(403);
      expect(sinPermiso.json().code).toBe('FORBIDDEN');
    } finally {
      app.security.executeMethod = original;
    }
    expect(ejecuciones).toBe(0);
  });

  it('AC-006: cache-service caído responde 503 y el BO no se ejecuta (falla cerrado)', async () => {
    const muerto = await startCacheDouble({ adminToken: ADMIN_TOKEN });
    const cacheMuerto = createCacheClient({
      address: muerto.address,
      adminToken: ADMIN_TOKEN,
      timeoutMs: 500,
    });
    await muerto.stop();

    const config = loadConfig();
    const appMuerta = buildApp({
      config,
      db,
      logger: createLogger({ level: 'silent', serviceName: 'auth-test' }),
      cache: cacheMuerto,
    });
    appMuerta.security.refreshBo();
    const original = appMuerta.security.executeMethod;
    let ejecuciones = 0;
    appMuerta.security.executeMethod = async (...args) => {
      ejecuciones += 1;
      return original(...args);
    };

    try {
      const creado = await registrar();
      const token = await login(creado);
      const response = await appMuerta.inject({
        method: 'POST',
        url: '/execute',
        headers: { authorization: `Bearer ${token}` },
        payload: { action: 'GET_MY_PROFILE', params: {} },
      });
      expect(response.statusCode).toBe(503);
      expect(response.json().code).toBe('SERVICE_UNAVAILABLE');
      expect(ejecuciones).toBe(0);
    } finally {
      await appMuerta.close();
      cacheMuerto.close();
    }
  });

  it('params inválidos responden 400 VALIDATION_ERROR', async () => {
    const creado = await registrar();
    const token = await login(creado);
    const response = await ejecutar(token, {
      action: 'GET_MY_PROFILE',
      params: { inesperado: true },
    });
    expect(response.statusCode).toBe(400);
    expect(response.json().code).toBe('VALIDATION_ERROR');
  });

  it('una action autorizada sin esquema Zod no se ejecuta (500)', async () => {
    const creado = await registrar();
    const token = await login(creado);
    const response = await ejecutar(token, { action: ACTION_SIN_ESQUEMA, params: {} });
    expect(response.statusCode).toBe(500);
    expect(response.json().code).toBe('INTERNAL_ERROR');
    expect(response.json().detail).toBeUndefined();
  });

  it('el x-request-id entrante llega al userContext del BO', async () => {
    const creado = await registrar();
    const token = await login(creado);
    const original = app.security.executeMethod;
    let capturado: UserContext | undefined;
    app.security.executeMethod = async (descriptor, params, userContext) => {
      capturado = userContext;
      return original(descriptor, params, userContext);
    };
    try {
      const response = await ejecutar(
        token,
        { action: 'GET_MY_PROFILE', params: {} },
        { 'x-request-id': 'req-fijo-123' },
      );
      expect(response.statusCode).toBe(200);
    } finally {
      app.security.executeMethod = original;
    }
    expect(capturado?.requestId).toBe('req-fijo-123');
  });

  it('ErrorNegocio del BO → problem+json; error no controlado → 500', async () => {
    const creado = await registrar();
    const token = await login(creado);
    // Usuario inexistente para el BO: se borra tras emitir el token.
    await db.query('DELETE FROM refresh_token WHERE usuario_id = $1', [creado.userId]);
    await db.query('DELETE FROM usuario_perfil WHERE usuario_id = $1', [creado.userId]);
    await db.query('DELETE FROM usuario WHERE id = $1', [creado.userId]);

    const controlado = await ejecutar(token, { action: 'GET_MY_PROFILE', params: {} });
    expect(controlado.statusCode).toBe(404);
    expect(controlado.headers['content-type']).toContain('application/problem+json');
    expect(controlado.json().code).toBe('NOT_FOUND');

    const otro = await registrar();
    const otroToken = await login(otro);
    const original = app.security.executeMethod;
    app.security.executeMethod = async () => {
      throw new Error('boom interno');
    };
    try {
      const noControlado = await ejecutar(otroToken, { action: 'GET_MY_PROFILE', params: {} });
      expect(noControlado.statusCode).toBe(500);
      expect(noControlado.json().code).toBe('INTERNAL_ERROR');
      expect(noControlado.json().detail).toBeUndefined();
    } finally {
      app.security.executeMethod = original;
    }
  });

  it('AC-014: la migración siembra la action y sus permisos (solo hacia adelante)', async () => {
    const sql = readFileSync(MIGRATION_PATH, 'utf8');
    expect(/^\d{3}_.+\.sql$/.test(MIGRATION_PATH.split('/').pop() ?? '')).toBe(true);
    expect(sql).not.toMatch(/\b(DROP|TRUNCATE|ALTER)\b/i);
    expect(sql).toContain('GET_MY_PROFILE');

    const metodo = await db.query(
      `SELECT s.nombre AS subsistema, c.nombre AS clase, m.nombre AS metodo
       FROM metodo m
       JOIN clase c ON c.id = m.clase_id
       JOIN subsistema s ON s.id = c.subsistema_id
       WHERE m.action = 'GET_MY_PROFILE'`,
    );
    expect(metodo.rows[0]).toEqual({
      subsistema: 'Security',
      clase: 'Perfil',
      metodo: 'miPerfil',
    });

    const permisos = await db.query(
      `SELECT count(*)::int AS n
       FROM permiso_metodo pm
       JOIN metodo m ON m.id = pm.metodo_id
       JOIN perfil p ON p.id = pm.perfil_id
       WHERE m.action = 'GET_MY_PROFILE' AND p.nombre_perfil = ANY($1::text[])`,
      [PERFILES_CON_PERMISO],
    );
    expect(permisos.rows[0]?.n).toBe(9);
  });
});

describe('apagado ordenado (AC-013)', () => {
  /** Espera hasta que el servicio responda en `url` (o falla por timeout). */
  const waitFor = async (url: string, timeoutMs = 30_000): Promise<Response> => {
    const deadline = Date.now() + timeoutMs;
    let lastError: unknown;
    while (Date.now() < deadline) {
      try {
        return await fetch(url);
      } catch (error) {
        lastError = error;
        await new Promise((resolve) => setTimeout(resolve, 200));
      }
    }
    throw lastError instanceof Error ? lastError : new Error('timeout esperando el servicio');
  };

  /** Arranca `src/index.ts` como proceso real con el entorno indicado. */
  const startService = (env: Record<string, string>): ChildProcess =>
    spawn(process.execPath, ['--import', 'tsx', 'src/index.ts'], {
      cwd: SERVICE_ROOT,
      env: { ...process.env, ...env },
      stdio: ['ignore', 'ignore', 'ignore'],
    });

  it('SIGTERM cierra gRPC, HTTP y el pool con código 0', async () => {
    const port = await freePort();
    const child = startService({
      NODE_ENV: 'test',
      HOST: '127.0.0.1',
      PORT: String(port),
      LOG_LEVEL: 'silent',
    });
    try {
      const health = await waitFor(`http://127.0.0.1:${port}/healthz`);
      expect(health.status).toBe(200);

      const exited = new Promise<number | null>((resolve) => child.on('close', resolve));
      child.kill('SIGTERM');
      expect(await exited).toBe(0);
    } finally {
      if (child.exitCode === null) child.kill('SIGKILL');
    }
  }, 40_000);
});

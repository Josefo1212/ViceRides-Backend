import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../../src/app.js';
import { loadQueryCatalog } from '../../src/bo/Security/loader.js';
import { loadConfig } from '../../src/config/env.js';
import { Database } from '../../src/database/Database.js';
import { createLogger } from '../../src/lib/logger.js';
import type { UserContext } from '../../src/lib/context.js';
import { createRevokedTokensSet } from '../../src/security/RevokedTokensSet.js';
import { createSecurity, type Security } from '../../src/security/Security.js';
import { provisionFixtures, type AuthFixtures } from './support/auth-fixtures.js';

const QUERIES_PATH = fileURLToPath(new URL('../../src/bo/Security/queries.yaml', import.meta.url));
const MIGRATION_PATH = fileURLToPath(
  new URL('../../db/migrations/001_security_actions.sql', import.meta.url),
);
const ACTION_SIN_ESQUEMA = 'TEMP_NO_SCHEMA';

/**
 * Integración del camino de ejecución (`POST /execute`) contra la BD de
 * desarrollo (Neon), sin contenedores (ADR-0001). Crea sus propios usuarios y
 * datos temporales (perfil sin permiso, `metodo` sin esquema) y limpia en
 * `afterAll`.
 */
describe('motor de reflexión y POST /execute (integración)', () => {
  let db: Database;
  let app: ReturnType<typeof buildApp>;
  let fixtures: AuthFixtures;
  let security: Security;
  let perfilSinPermisoId: number;
  let metodoSinEsquemaId: number;
  const emails: string[] = [];

  /** Asegura el catálogo de la action (aplica la migración si no está aplicada). */
  const ensureCatalog = async (): Promise<void> => {
    const existe = await db.query("SELECT 1 FROM metodo WHERE action = 'GET_MY_PROFILE'");
    if (existe.rowCount === 0) {
      await db.query(readFileSync(MIGRATION_PATH, 'utf8'));
    }
  };

  beforeAll(async () => {
    process.env.ARGON2_MEMORY_KIB = '1024';
    process.env.ARGON2_TIME_COST = '1';
    process.env.ARGON2_PARALLELISM = '1';
    const config = loadConfig();
    db = new Database(config);
    await ensureCatalog();

    security = createSecurity({ db, queries: loadQueryCatalog(QUERIES_PATH) });
    security.refreshBo();
    await security.loadCaches();

    app = buildApp({
      config,
      db,
      logger: createLogger({ level: 'silent', serviceName: 'auth-test' }),
      revoked: createRevokedTokensSet(),
      security,
    });
    fixtures = await provisionFixtures(db);

    // Perfil temporal sin ningún permiso (para AC-008).
    const perfil = await db.query(
      `INSERT INTO perfil (nombre_perfil, descripcion)
       VALUES ($1, 'Perfil temporal sin permisos')
       RETURNING id`,
      [`SinPermiso-${randomUUID().slice(0, 8)}`],
    );
    perfilSinPermisoId = perfil.rows[0]?.id as number;

    // `metodo` temporal sin esquema Zod (para AC-011).
    const metodo = await db.query(
      `INSERT INTO metodo (clase_id, nombre, action, descripcion)
       SELECT c.id, $1, $2, 'Método temporal sin esquema'
       FROM clase c JOIN subsistema s ON s.id = c.subsistema_id
       WHERE s.nombre = 'Security' AND c.nombre = 'Perfil'
       ON CONFLICT (action) DO UPDATE SET nombre = EXCLUDED.nombre
       RETURNING id`,
      [`temp${randomUUID().slice(0, 6)}`, ACTION_SIN_ESQUEMA],
    );
    metodoSinEsquemaId = metodo.rows[0]?.id as number;
    await db.query(
      'INSERT INTO permiso_metodo (perfil_id, metodo_id) VALUES ($1, $2) ON CONFLICT DO NOTHING',
      [perfilSinPermisoId, metodoSinEsquemaId],
    );
    // El usuario por defecto tiene Pasajero; se le concede el método sin esquema.
    await db.query(
      `INSERT INTO permiso_metodo (perfil_id, metodo_id)
       SELECT p.id, $1 FROM perfil p WHERE p.nombre_perfil = 'Pasajero'
       ON CONFLICT DO NOTHING`,
      [metodoSinEsquemaId],
    );
    await security.loadCaches();
  });

  afterAll(async () => {
    await app.close();
    await db.query('DELETE FROM permiso_metodo WHERE metodo_id = $1', [metodoSinEsquemaId]);
    await db.query('DELETE FROM metodo WHERE id = $1', [metodoSinEsquemaId]);
    await fixtures.cleanup(emails);
    await db.query('DELETE FROM perfil WHERE id = $1', [perfilSinPermisoId]);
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

  it('AC-003: el ActionMap omite las filas inactivas', async () => {
    await db.query("UPDATE metodo SET activo = false WHERE action = 'GET_MY_PROFILE'");
    try {
      await security.loadCaches();
      expect(security.resolveAction('GET_MY_PROFILE')).toBeUndefined();
    } finally {
      await db.query("UPDATE metodo SET activo = true WHERE action = 'GET_MY_PROFILE'");
      await security.loadCaches();
    }
    expect(security.resolveAction('GET_MY_PROFILE')).toMatchObject({
      subsistema: 'Security',
      clase: 'Perfil',
      metodo: 'miPerfil',
    });
  });

  it('AC-004: el PermissionMethodMap trae las llaves de los perfiles activos', async () => {
    const perfiles = await db.query(
      "SELECT id FROM perfil WHERE nombre_perfil IN ('Pasajero','Conductor','OperadorFlota','Superusuario')",
    );
    for (const fila of perfiles.rows) {
      expect(security.permissionMethodMap.has(`Security_Perfil_miPerfil_${fila.id}`)).toBe(true);
    }
  });

  it('AC-005: sin Authorization responde 401 AUTH_TOKEN_INVALID', async () => {
    const response = await ejecutar(undefined, { action: 'GET_MY_PROFILE', params: {} });
    expect(response.statusCode).toBe(401);
    expect(response.json().code).toBe('AUTH_TOKEN_INVALID');
  });

  it('AC-006: un access token inválido responde 401 AUTH_TOKEN_INVALID', async () => {
    const response = await ejecutar('no-es-un-jwt', { action: 'GET_MY_PROFILE', params: {} });
    expect(response.statusCode).toBe(401);
    expect(response.json().code).toBe('AUTH_TOKEN_INVALID');
  });

  it('AC-007: un access token revocado (logout) responde 401', async () => {
    const creado = await registrar();
    const token = await login(creado);
    const logout = await app.inject({
      method: 'POST',
      url: '/logout',
      headers: { authorization: `Bearer ${token}` },
    });
    expect(logout.statusCode).toBe(200);

    const response = await ejecutar(token, { action: 'GET_MY_PROFILE', params: {} });
    expect(response.statusCode).toBe(401);
    expect(response.json().code).toBe('AUTH_TOKEN_INVALID');
  });

  it('AC-008: action desconocida o sin permiso responde 403 FORBIDDEN', async () => {
    const creado = await registrar();
    const token = await login(creado);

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
  });

  it('AC-009: params inválidos responden 400 VALIDATION_ERROR', async () => {
    const creado = await registrar();
    const token = await login(creado);
    const response = await ejecutar(token, {
      action: 'GET_MY_PROFILE',
      params: { inesperado: true },
    });
    expect(response.statusCode).toBe(400);
    expect(response.json().code).toBe('VALIDATION_ERROR');
  });

  it('AC-010: GET_MY_PROFILE permitida devuelve los datos públicos del usuario', async () => {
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
  });

  it('AC-011: una action sin esquema Zod no se ejecuta (500)', async () => {
    const creado = await registrar();
    const token = await login(creado);
    const response = await ejecutar(token, { action: ACTION_SIN_ESQUEMA, params: {} });
    expect(response.statusCode).toBe(500);
    expect(response.json().code).toBe('INTERNAL_ERROR');
    expect(response.json().detail).toBeUndefined();
  });

  it('AC-012: el x-request-id entrante llega al userContext del BO', async () => {
    const creado = await registrar();
    const token = await login(creado);
    const original = security.executeMethod;
    let capturado: UserContext | undefined;
    security.executeMethod = async (descriptor, params, userContext) => {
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
      security.executeMethod = original;
    }
    expect(capturado?.requestId).toBe('req-fijo-123');
  });

  it('AC-013: ErrorNegocio del BO → problem+json; error no controlado → 500', async () => {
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
    const original = security.executeMethod;
    security.executeMethod = async () => {
      throw new Error('boom interno');
    };
    try {
      const noControlado = await ejecutar(otroToken, { action: 'GET_MY_PROFILE', params: {} });
      expect(noControlado.statusCode).toBe(500);
      expect(noControlado.json().code).toBe('INTERNAL_ERROR');
      expect(noControlado.json().detail).toBeUndefined();
    } finally {
      security.executeMethod = original;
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
       WHERE m.action = 'GET_MY_PROFILE'`,
    );
    expect(permisos.rows[0]?.n).toBe(4);
  });
});

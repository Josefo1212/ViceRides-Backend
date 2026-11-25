import { randomUUID } from 'node:crypto';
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

const MIGRATION_001 = fileURLToPath(
  new URL('../../db/migrations/001_security_actions.sql', import.meta.url),
);
const MIGRATION_002 = fileURLToPath(
  new URL('../../db/migrations/002_rbac_admin.sql', import.meta.url),
);
const MIGRATION_005 = fileURLToPath(
  new URL('../../db/migrations/005_menu_perfil.sql', import.meta.url),
);
const ADMIN_TOKEN = 'token-menu-it';
const PERFILES = [
  'Pasajero',
  'ClienteDelivery',
  'Conductor',
  'Repartidor',
  'Comercio',
  'OperadorFlota',
  'Soporte',
  'Auditor',
  'Superusuario',
] as const;

/**
 * `GET_MY_MENU` contra la BD de desarrollo (Neon) y un `cache-service` real en
 * proceso (`startCacheDouble`), sin contenedores (ADR-0001). El catálogo de
 * navegación está vacío en la BD; la prueba siembra **opciones temporales**
 * (`menu` + `opcion` + `permiso_opcion`) para ejercitar la ruta real del SQL y
 * las limpia en `afterAll` (AC-009).
 */
describe('GET_MY_MENU por perfil (integración)', () => {
  let db: Database;
  let app: ReturnType<typeof buildApp>;
  let cache: CacheClient;
  let double: CacheDouble;
  let fixtures: AuthFixtures;
  let pasajeroId: number;
  let conductorId: number;
  let repartidorId: number;
  let menuId: number;
  let opcionAId: number;
  let opcionBId: number;
  const emails: string[] = [];
  const sufijo = randomUUID().slice(0, 8);

  /** Asegura el catálogo RBAC (aplica las migraciones si faltan). */
  const ensureCatalog = async (): Promise<void> => {
    const base = await db.query("SELECT 1 FROM metodo WHERE action = 'GET_MY_PROFILE'");
    if (base.rowCount === 0) await db.query(readFileSync(MIGRATION_001, 'utf8'));
    const admin = await db.query("SELECT 1 FROM metodo WHERE action = 'LIST_SUBSYSTEMS'");
    if (admin.rowCount === 0) await db.query(readFileSync(MIGRATION_002, 'utf8'));
    const menu = await db.query("SELECT 1 FROM metodo WHERE action = 'GET_MY_MENU'");
    if (menu.rowCount === 0) await db.query(readFileSync(MIGRATION_005, 'utf8'));
  };

  beforeAll(async () => {
    process.env.ARGON2_MEMORY_KIB = '1024';
    process.env.ARGON2_TIME_COST = '1';
    process.env.ARGON2_PARALLELISM = '1';
    const config = loadConfig();
    db = new Database(config);
    await ensureCatalog();
    fixtures = await provisionFixtures(db);

    const perfiles = await db.query<{ id: number; nombre_perfil: string }>(
      `SELECT id, nombre_perfil FROM perfil WHERE nombre_perfil = ANY($1::text[])`,
      [['Pasajero', 'Conductor', 'Repartidor']],
    );
    const idDe = (nombre: string): number =>
      perfiles.rows.find((fila) => fila.nombre_perfil === nombre)!.id;
    pasajeroId = idDe('Pasajero');
    conductorId = idDe('Conductor');
    repartidorId = idDe('Repartidor');

    const subsistema = await db.query<{ id: number }>(
      "SELECT id FROM subsistema WHERE nombre = 'Security'",
    );
    const subsistemaId = subsistema.rows[0]!.id;

    menuId = (
      await db.query<{ id: number }>(
        `INSERT INTO menu (subsistema_id, nombre, icono, orden)
         VALUES ($1, $2, 'car', 0) RETURNING id`,
        [subsistemaId, `Menu-${sufijo}`],
      )
    ).rows[0]!.id;
    opcionAId = (
      await db.query<{ id: number }>(
        `INSERT INTO opcion (subsistema_id, menu_id, nombre, ruta_frontend, descripcion, orden)
         VALUES ($1, $2, $3, $4, 'opcion A', 0) RETURNING id`,
        [subsistemaId, menuId, `OpcionA-${sufijo}`, `/a/${sufijo}`],
      )
    ).rows[0]!.id;
    opcionBId = (
      await db.query<{ id: number }>(
        `INSERT INTO opcion (subsistema_id, menu_id, nombre, ruta_frontend, descripcion, orden)
         VALUES ($1, NULL, $2, $3, NULL, 1) RETURNING id`,
        [subsistemaId, `OpcionB-${sufijo}`, `/b/${sufijo}`],
      )
    ).rows[0]!.id;

    // Pasajero ve la opción A (con menú); Conductor, la B (pantalla directa).
    await db.query(
      `INSERT INTO permiso_opcion (perfil_id, opcion_id)
       VALUES ($1, $2), ($3, $4) ON CONFLICT DO NOTHING`,
      [pasajeroId, opcionAId, conductorId, opcionBId],
    );

    const permissions = new Set([
      permissionKey('Security', 'Menu', 'miMenu', pasajeroId),
      permissionKey('Security', 'Menu', 'miMenu', conductorId),
    ]);
    const actions = new Map([
      ['GET_MY_MENU', { subsistema: 'Security', clase: 'Menu', metodo: 'miMenu' }],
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
    // Limpieza de las opciones temporales (AC-009: sin datos de navegación).
    await db.query('DELETE FROM permiso_opcion WHERE opcion_id = ANY($1::int[])', [
      [opcionAId, opcionBId],
    ]);
    await db.query('DELETE FROM opcion WHERE id = ANY($1::int[])', [[opcionAId, opcionBId]]);
    await db.query('DELETE FROM menu WHERE id = $1', [menuId]);
    await fixtures.cleanup(emails);
    await db.close();
  });

  /** Registra un usuario (Pasajero por defecto), le suma Conductor y hace login. */
  const registrarConDosPerfiles = async (): Promise<string> => {
    const email = `menu-${randomUUID()}@example.com`;
    const username = `menu${randomUUID().slice(0, 8)}`;
    const password = 'Secreta123';
    emails.push(email);

    const registro = await app.inject({
      method: 'POST',
      url: '/register',
      payload: {
        idCard: `V${randomUUID().slice(0, 8)}`,
        firstName: 'Marta',
        lastName: 'Núñez',
        email,
        phone: '+584121234567',
        cityId: fixtures.ciudadId,
        username,
        password,
      },
    });
    expect(registro.statusCode).toBe(201);
    const userId = registro.json().data.userId as string;
    await db.query(
      `INSERT INTO usuario_perfil (usuario_id, perfil_id)
       VALUES ($1, $2) ON CONFLICT DO NOTHING`,
      [userId, conductorId],
    );

    const login = await app.inject({
      method: 'POST',
      url: '/login',
      payload: { identifier: username, password },
    });
    expect(login.statusCode).toBe(200);
    return login.json().data.accessToken as string;
  };

  const ejecutar = (token: string, params: unknown) =>
    app.inject({
      method: 'POST',
      url: '/execute',
      headers: { authorization: `Bearer ${token}` },
      payload: { action: 'GET_MY_MENU', params },
    });

  it('AC-002: sin profileId devuelve la unión de la sesión (con deduplicación)', async () => {
    const token = await registrarConDosPerfiles();
    const response = await ejecutar(token, {});

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      ok: true,
      data: {
        options: [
          {
            id: opcionAId,
            name: `OpcionA-${sufijo}`,
            route: `/a/${sufijo}`,
            description: 'opcion A',
            subsystem: 'Security',
            menu: `Menu-${sufijo}`,
            icon: 'car',
          },
          {
            id: opcionBId,
            name: `OpcionB-${sufijo}`,
            route: `/b/${sufijo}`,
            description: null,
            subsystem: 'Security',
            menu: null,
            icon: null,
          },
        ],
      },
    });
  });

  it('AC-002: con profileId de la sesión devuelve solo ese perfil', async () => {
    const token = await registrarConDosPerfiles();

    const soloPasajero = await ejecutar(token, { profileId: pasajeroId });
    expect(soloPasajero.statusCode).toBe(200);
    expect(soloPasajero.json().data.options.map((o: { id: number }) => o.id)).toEqual([opcionAId]);

    const soloConductor = await ejecutar(token, { profileId: conductorId });
    expect(soloConductor.statusCode).toBe(200);
    expect(soloConductor.json().data.options.map((o: { id: number }) => o.id)).toEqual([opcionBId]);
  });

  it('AC-003: un profileId ajeno a la sesión responde 403 FORBIDDEN', async () => {
    const token = await registrarConDosPerfiles();
    const response = await ejecutar(token, { profileId: repartidorId });

    expect(response.statusCode).toBe(403);
    expect(response.json().code).toBe('FORBIDDEN');
  });

  it('AC-004: un profileId no entero positivo responde 400 VALIDATION_ERROR', async () => {
    const token = await registrarConDosPerfiles();

    const texto = await ejecutar(token, { profileId: 'abc' });
    expect(texto.statusCode).toBe(400);
    expect(texto.json().code).toBe('VALIDATION_ERROR');

    const cero = await ejecutar(token, { profileId: 0 });
    expect(cero.statusCode).toBe(400);
    expect(cero.json().code).toBe('VALIDATION_ERROR');
  });
});

/**
 * AC-007, AC-009: la migración `005_menu_perfil.sql` siembra la acción
 * `GET_MY_MENU` (solo DML, idempotente) y **no** siembra datos de navegación.
 */
describe('migración 005_menu_perfil (integración)', () => {
  let db: Database;

  const count = async (sql: string, params: unknown[] = []): Promise<number> => {
    const result = await db.query<{ n: number }>(sql, params);
    return result.rows[0]!.n;
  };

  beforeAll(async () => {
    db = new Database(loadConfig());
    await db.query(readFileSync(MIGRATION_001, 'utf8'));
    await db.query(readFileSync(MIGRATION_002, 'utf8'));
    await db.query(readFileSync(MIGRATION_005, 'utf8'));
  });

  afterAll(async () => {
    await db.close();
  });

  it('AC-007: la migración 005 es solo DML (sin DDL) y sin datos de navegación', () => {
    const sql = readFileSync(MIGRATION_005, 'utf8');
    expect(/^\d{3}_.+\.sql$/.test(MIGRATION_005.split('/').pop() ?? '')).toBe(true);
    expect(sql).not.toMatch(/\b(ALTER|DROP|TRUNCATE|CREATE)\b/i);
    expect(sql).toContain('GET_MY_MENU');
    expect(sql).not.toMatch(/INSERT INTO\s+(opcion|permiso_opcion|menu)\b/i);
  });

  it('AC-007: siembra la clase Menu y la acción GET_MY_MENU en Security', async () => {
    const metodo = await db.query<{ subsistema: string; clase: string; metodo: string }>(
      `SELECT s.nombre AS subsistema, c.nombre AS clase, m.nombre AS metodo
       FROM metodo m
       JOIN clase c ON c.id = m.clase_id
       JOIN subsistema s ON s.id = c.subsistema_id
       WHERE m.action = 'GET_MY_MENU'`,
    );
    expect(metodo.rows[0]).toEqual({
      subsistema: 'Security',
      clase: 'Menu',
      metodo: 'miMenu',
    });
  });

  it('AC-007: concede el permiso base de GET_MY_MENU a los 9 perfiles', async () => {
    const n = await count(
      `SELECT count(*)::int AS n
       FROM permiso_metodo pm
       JOIN metodo m ON m.id = pm.metodo_id
       JOIN perfil p ON p.id = pm.perfil_id
       WHERE m.action = 'GET_MY_MENU' AND p.nombre_perfil = ANY($1::text[])`,
      [PERFILES],
    );
    expect(n).toBe(PERFILES.length);
  });

  it('AC-007: reejecutar la migración no cambia el catálogo (idempotente)', async () => {
    const snapshot = async () => ({
      clases: await count('SELECT count(*)::int AS n FROM clase'),
      metodos: await count('SELECT count(*)::int AS n FROM metodo'),
      permisos: await count('SELECT count(*)::int AS n FROM permiso_metodo'),
    });

    const antes = await snapshot();
    await db.query(readFileSync(MIGRATION_005, 'utf8'));
    expect(await snapshot()).toEqual(antes);
  });

  it('AC-009: la navegación sigue vacía (opcion/permiso_opcion sin datos de seed)', async () => {
    // La prueba de integración de menú limpia sus fixtures; las migraciones no
    // siembran navegación. Se comprueba que 005 no la introduce.
    const sql = readFileSync(MIGRATION_005, 'utf8');
    expect(sql).not.toMatch(/INSERT INTO\s+opcion\b/i);
    expect(sql).not.toMatch(/INSERT INTO\s+permiso_opcion\b/i);
  });
});

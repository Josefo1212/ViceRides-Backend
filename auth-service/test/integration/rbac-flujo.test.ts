import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { decodeJwt } from 'jose';
import { pino } from 'pino';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../../src/app.js';
import { loadConfig } from '../../src/config/env.js';
import { Database } from '../../src/database/Database.js';
import { createCacheClient, type CacheClient } from '../../src/grpc/CacheClient.js';
import { setInvalidationPort } from '../../src/lib/invalidation.js';
import { createLogger } from '../../src/lib/logger.js';
import { permissionKey, startCacheDouble, type CacheDouble } from '../support/cache.js';
import { provisionFixtures, type AuthFixtures } from './support/auth-fixtures.js';
import { gestorPerfilesTemporales, nombrePerfilTemporal } from './support/rbac-fixtures.js';

const MIGRATION_001 = fileURLToPath(
  new URL('../../db/migrations/001_security_actions.sql', import.meta.url),
);
const MIGRATION_002 = fileURLToPath(
  new URL('../../db/migrations/002_rbac_admin.sql', import.meta.url),
);
const ADMIN_TOKEN = 'token-flujo-it';

interface AccionCatalogo {
  readonly action: string;
  readonly subsistema: string;
  readonly clase: string;
  readonly metodo: string;
  readonly perfil_id: number | null;
}

/**
 * AC-019…AC-021: flujo completo por `POST /execute` con un `cache-service`
 * **real en proceso** (`startCacheDouble`) y el puerto de invalidación cableado
 * por `buildApp`. Comprueba `ReloadPermissions` tras perfil/permiso,
 * `RevokeUserTokens({ userId, since })` (segundos) tras cambiar los perfiles de
 * un usuario, que el `execute` posterior a la revocación da `401`, y que la
 * invalidación es best-effort (cache caído → la operación responde igual).
 */
describe('RBAC 006 — flujo completo con cache-service real (integración)', () => {
  let db: Database;
  let app: ReturnType<typeof buildApp>;
  let cache: CacheClient;
  let double: CacheDouble;
  let fixtures: AuthFixtures;
  let gestor: ReturnType<typeof gestorPerfilesTemporales>;
  let adminToken: string;
  let adminId: string;
  let objetivoId: string;
  let objetivoToken: string;
  let perfiles: Record<string, number>;
  const emails: string[] = [];

  /** Asegura el catálogo (aplica las migraciones si no están aplicadas). */
  const ensureCatalog = async (): Promise<void> => {
    const uno = await db.query("SELECT 1 FROM metodo WHERE action = 'GET_MY_PROFILE'");
    if (uno.rowCount === 0) {
      await db.query(readFileSync(MIGRATION_001, 'utf8'));
    }
    const dos = await db.query("SELECT 1 FROM metodo WHERE action = 'LIST_SUBSYSTEMS'");
    if (dos.rowCount === 0) {
      await db.query(readFileSync(MIGRATION_002, 'utf8'));
    }
  };

  const registrar = async (prefijo: string) => {
    const email = `${prefijo}-${randomUUID()}@example.com`;
    const username = `${prefijo}${randomUUID().slice(0, 8)}`;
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
    return { userId: response.json().data.userId as string, username, password };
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

  const ejecutar = (token: string, payload: unknown) =>
    app.inject({
      method: 'POST',
      url: '/execute',
      headers: { authorization: `Bearer ${token}` },
      payload,
    });

  /** Espera a que el reloj avance más allá del `iat` indicado (segundos). */
  const esperarSiguienteSegundo = async (iat: number): Promise<void> => {
    while (Math.floor(Date.now() / 1000) <= iat) {
      await new Promise((resolve) => setTimeout(resolve, 100));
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
    gestor = gestorPerfilesTemporales(db);

    // Catálogo y permisos reales de la BD para el doble (mismo `.proto`).
    const catalogo = await db.query<AccionCatalogo>(
      `SELECT m.action, s.nombre AS subsistema, c.nombre AS clase, m.nombre AS metodo, pm.perfil_id
       FROM metodo m
       JOIN clase c ON c.id = m.clase_id
       JOIN subsistema s ON s.id = c.subsistema_id
       LEFT JOIN permiso_metodo pm ON pm.metodo_id = m.id`,
    );
    const actions = new Map<string, { subsistema: string; clase: string; metodo: string }>();
    const permissions = new Set<string>();
    for (const fila of catalogo.rows) {
      actions.set(fila.action, {
        subsistema: fila.subsistema,
        clase: fila.clase,
        metodo: fila.metodo,
      });
      if (fila.perfil_id !== null) {
        permissions.add(permissionKey(fila.subsistema, fila.clase, fila.metodo, fila.perfil_id));
      }
    }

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

    perfiles = {};
    for (const nombre of ['Pasajero', 'Conductor', 'Superusuario']) {
      const fila = await db.query<{ id: number }>(
        'SELECT id FROM perfil WHERE nombre_perfil = $1',
        [nombre],
      );
      perfiles[nombre] = fila.rows[0]!.id;
    }

    // Administrador: se le concede `Superusuario` (bootstrap por SQL) y entra.
    const admin = await registrar('flujoadmin');
    adminId = admin.userId;
    await db.query(
      `INSERT INTO usuario_perfil (usuario_id, perfil_id)
       SELECT $1, id FROM perfil WHERE nombre_perfil = 'Superusuario'
       ON CONFLICT DO NOTHING`,
      [adminId],
    );
    adminToken = await login(admin);

    // Objetivo: usuario normal con `Pasajero` (asignado al registrarse).
    const objetivo = await registrar('flujoobjetivo');
    objetivoId = objetivo.userId;
    objetivoToken = await login(objetivo);
  });

  afterAll(async () => {
    setInvalidationPort(undefined);
    await app.close();
    cache.close();
    await double.stop();
    await gestor.limpiar();
    await fixtures.cleanup(emails);
    await db.close();
  });

  it('AC-019: las mutaciones de perfil y permiso notifican ReloadPermissions', async () => {
    const antes = double.reloadCount;

    const creado = await ejecutar(adminToken, {
      action: 'CREATE_PROFILE',
      params: { name: nombrePerfilTemporal('Flujo'), description: 'perfil del flujo' },
    });
    expect(creado.statusCode).toBe(200);
    const profileId = creado.json().data.profile.id as number;
    gestor.registrar(profileId);

    const concedido = await ejecutar(adminToken, {
      action: 'GRANT_PERMISSION',
      params: { profileId, action: 'LIST_PROFILES' },
    });
    expect(concedido.statusCode).toBe(200);

    const estado = await ejecutar(adminToken, {
      action: 'SET_PROFILE_ACTIVE',
      params: { profileId, active: false },
    });
    expect(estado.statusCode).toBe(200);

    expect(double.reloadCount - antes).toBe(3);
  });

  it('AC-020: SET_USER_PROFILES revoca los tokens del usuario y el execute posterior da 401', async () => {
    const iat = decodeJwt(objetivoToken).iat as number;
    await esperarSiguienteSegundo(iat);

    const respuesta = await ejecutar(adminToken, {
      action: 'SET_USER_PROFILES',
      params: { userId: objetivoId, profileIds: [perfiles.Conductor!] },
    });
    expect(respuesta.statusCode).toBe(200);
    expect(respuesta.json().data).toMatchObject({
      userId: objetivoId,
      profiles: [{ id: perfiles.Conductor!, name: 'Conductor' }],
    });

    const entrada = double.revokedUserEntries.at(-1);
    expect(entrada).toMatchObject({ userId: objetivoId });
    // `since` en segundos Unix, posterior al `iat` del token revocado.
    expect(Number.isInteger(entrada?.since)).toBe(true);
    expect(entrada!.since).toBeGreaterThan(iat);
    expect(Math.abs(entrada!.since - Math.floor(Date.now() / 1000))).toBeLessThanOrEqual(2);

    // El token emitido antes de la revocación queda inválido.
    const posterior = await ejecutar(objetivoToken, { action: 'GET_MY_PROFILE', params: {} });
    expect(posterior.statusCode).toBe(401);
    expect(posterior.json().code).toBe('AUTH_TOKEN_INVALID');
  });

  it('AC-021: la invalidación es best-effort (cache caído → la operación responde igual)', async () => {
    const lineas: string[] = [];
    const logger = pino(
      { level: 'error', base: undefined },
      { write: (linea: string) => void lineas.push(linea) },
    );
    const cacheCaido: CacheClient = {
      ...cache,
      reloadPermissions: async () => {
        throw new Error('cache caído (ReloadPermissions)');
      },
    };
    const config = loadConfig();
    const appCaida = buildApp({ config, db, logger, cache: cacheCaido });
    appCaida.security.refreshBo();

    try {
      const creado = await appCaida.inject({
        method: 'POST',
        url: '/execute',
        headers: { authorization: `Bearer ${adminToken}` },
        payload: {
          action: 'CREATE_PROFILE',
          params: { name: nombrePerfilTemporal('BestEffort') },
        },
      });
      expect(creado.statusCode).toBe(200);
      const profileId = creado.json().data.profile.id as number;
      gestor.registrar(profileId);

      // El adaptador registró el fallo (nunca el token ni la credencial).
      expect(lineas.some((linea) => linea.includes('ReloadPermissions'))).toBe(true);
      expect(lineas.join('\n')).not.toContain(ADMIN_TOKEN);
    } finally {
      await appCaida.close();
      setInvalidationPort(undefined);
    }
  });
});

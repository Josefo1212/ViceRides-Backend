import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../../src/app.js';
import { loadConfig } from '../../src/config/env.js';
import { Database } from '../../src/database/Database.js';
import { createAuthClient, type AuthClient } from '../../src/grpc/AuthClient.js';
import { createCacheClient, type CacheClient } from '../../src/grpc/CacheClient.js';
import { createLogger } from '../../src/lib/logger.js';
import { createJwtVerifier, type JwtVerifier } from '../../src/services/JwtVerifier.js';
import { startAuthDouble, type AuthDouble } from '../support/auth.js';
import { permissionKey, startCacheDouble, type CacheDouble } from '../support/cache.js';

const USER_ID = '22222222-2222-2222-2222-222222222222';
const EMAIL = 'super@example.com';
const CIUDAD_INEXISTENTE = 2_000_000_000;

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

const ADMIN_METODOS = ['crearZona', 'editarZona', 'cambiarEstadoZona'] as const;

/**
 * Integración de las cuatro `actions` de zona (spec 011) contra la BD de
 * desarrollo (Neon, ADR-0001) con **dobles gRPC reales en proceso** (NFR-005):
 * `auth-service` sirve el JWKS y `cache-service` resuelve/autoriza la `action`.
 * Un **fixture de geografía** (creado por la propia prueba) aporta la ciudad y
 * el estado temporales; `api-viajes` nunca siembra `ciudad`/`entidad_federal`
 * (Art. 1.3).
 */
describe('zonas — POST /execute (integración)', () => {
  let db: Database;
  let authDouble: AuthDouble;
  let cacheDouble: CacheDouble;
  let auth: AuthClient;
  let cache: CacheClient;
  let jwtVerifier: JwtVerifier;
  let app: ReturnType<typeof buildApp>;

  let perfilPorNombre: Map<string, number>;
  let estadoId: number;
  let ciudadId: number;
  let estadoNombre: string;
  let ciudadNombre: string;

  const logger = (): ReturnType<typeof createLogger> =>
    createLogger({ level: 'silent', serviceName: 'api-viajes-test' });

  beforeAll(async () => {
    const config = loadConfig();
    db = new Database(config);

    const perfiles = await db.query<{ id: number; nombre_perfil: string }>(
      `SELECT id, nombre_perfil FROM perfil WHERE nombre_perfil = ANY($1::text[])`,
      [[...PERFILES]],
    );
    perfilPorNombre = new Map(perfiles.rows.map((fila) => [fila.nombre_perfil, fila.id]));

    // Fixture de geografía (nombres únicos; se limpia en afterAll).
    const sufijo = randomUUID().slice(0, 8);
    estadoNombre = `Estado IT ${sufijo}`;
    ciudadNombre = `Ciudad IT ${sufijo}`;
    const estado = await db.query<{ id: number }>(
      `INSERT INTO entidad_federal (nombre) VALUES ($1) RETURNING id`,
      [estadoNombre],
    );
    estadoId = estado.rows[0]!.id;
    const ciudad = await db.query<{ id: number }>(
      `INSERT INTO ciudad (entidad_federal_id, nombre) VALUES ($1, $2) RETURNING id`,
      [estadoId, ciudadNombre],
    );
    ciudadId = ciudad.rows[0]!.id;

    const superusuarioId = perfilPorNombre.get('Superusuario')!;
    const permisos = new Set<string>();
    for (const id of perfilPorNombre.values()) {
      permisos.add(permissionKey('Trips', 'Zona', 'listarZonas', id));
    }
    for (const metodo of ADMIN_METODOS) {
      permisos.add(permissionKey('Trips', 'Zona', metodo, superusuarioId));
    }

    authDouble = await startAuthDouble();
    cacheDouble = await startCacheDouble({
      actions: new Map([
        ['LIST_ZONES', { subsistema: 'Trips', clase: 'Zona', metodo: 'listarZonas' }],
        ['CREATE_ZONE', { subsistema: 'Trips', clase: 'Zona', metodo: 'crearZona' }],
        ['EDIT_ZONE', { subsistema: 'Trips', clase: 'Zona', metodo: 'editarZona' }],
        ['SET_ZONE_ACTIVE', { subsistema: 'Trips', clase: 'Zona', metodo: 'cambiarEstadoZona' }],
      ]),
      permissions: permisos,
    });

    auth = createAuthClient({ address: authDouble.address, timeoutMs: 2_000 });
    cache = createCacheClient({ address: cacheDouble.address, timeoutMs: 2_000 });
    jwtVerifier = createJwtVerifier({
      auth,
      alg: config.JWT_ALG,
      issuer: config.JWT_ISSUER,
      audience: config.JWT_AUDIENCE,
    });
    await jwtVerifier.load();

    app = buildApp({
      config,
      db,
      logger: logger(),
      cache,
      auth,
      jwtVerifier,
    });
    app.security.refreshBo();
  });

  afterAll(async () => {
    await app.close();
    cache.close();
    auth.close();
    await cacheDouble.stop();
    await authDouble.stop();
    // Limpieza del fixture: primero las zonas, luego la ciudad y el estado.
    await db.query('DELETE FROM zona WHERE ciudad_id = $1', [ciudadId]);
    await db.query('DELETE FROM ciudad WHERE id = $1', [ciudadId]);
    await db.query('DELETE FROM entidad_federal WHERE id = $1', [estadoId]);
    await db.close();
  });

  const token = (perfil: string) =>
    authDouble.signAccess({
      sub: USER_ID,
      email: EMAIL,
      perfiles: [perfilPorNombre.get(perfil)!],
    });

  const ejecutar = (accessToken: string, action: string, params: Record<string, unknown> = {}) =>
    app.inject({
      method: 'POST',
      url: '/execute',
      headers: { authorization: `Bearer ${accessToken}` },
      payload: { action, params },
    });

  /** Crea una zona por la vía pública (admin) y devuelve su `data`. */
  const crearZona = async (name: string) => {
    const response = await ejecutar(await token('Superusuario'), 'CREATE_ZONE', {
      cityId: ciudadId,
      name,
    });
    expect(response.statusCode, response.body).toBe(200);
    return response.json().data as { id: number; name: string; isActive: boolean };
  };

  const totalEnCiudad = async (isActive?: boolean): Promise<number> => {
    const result = await db.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM zona
       WHERE ciudad_id = $1 AND ($2::boolean IS NULL OR activo = $2)`,
      [ciudadId, isActive ?? null],
    );
    return result.rows[0]!.n;
  };

  const existeZona = async (name: string): Promise<boolean> => {
    const result = await db.query('SELECT 1 FROM zona WHERE ciudad_id = $1 AND nombre = $2', [
      ciudadId,
      name,
    ]);
    return result.rowCount === 1;
  };

  it('AC-001: cualquier perfil lista zonas con cityName y stateName resueltos', async () => {
    const creada = await crearZona('Bella Vista');
    const response = await ejecutar(await token('Pasajero'), 'LIST_ZONES', { cityId: ciudadId });

    expect(response.statusCode, response.body).toBe(200);
    const data = response.json().data as {
      items: {
        id: number;
        name: string;
        cityId: number;
        cityName: string;
        stateId: number;
        stateName: string;
        isActive: boolean;
      }[];
      page: number;
      pageSize: number;
      total: number;
    };
    expect(data.page).toBe(1);
    expect(data.pageSize).toBe(20);
    const item = data.items.find((fila) => fila.id === creada.id);
    expect(item).toMatchObject({
      id: creada.id,
      name: 'Bella Vista',
      cityId: ciudadId,
      cityName: ciudadNombre,
      stateId: estadoId,
      stateName: estadoNombre,
      isActive: true,
    });
  });

  it('AC-002: filtra por cityId e isActive y el total coincide con las filas filtradas', async () => {
    const activa = await crearZona('Zona Activa');
    const inactiva = await crearZona('Zona Inactiva');
    const baja = await ejecutar(await token('Superusuario'), 'SET_ZONE_ACTIVE', {
      zoneId: inactiva.id,
      isActive: false,
    });
    expect(baja.statusCode, baja.body).toBe(200);

    const soloActivas = await ejecutar(await token('Superusuario'), 'LIST_ZONES', {
      cityId: ciudadId,
      isActive: true,
    });
    const activasData = soloActivas.json().data as { items: { id: number }[]; total: number };
    expect(activasData.total).toBe(await totalEnCiudad(true));
    expect(activasData.items.some((fila) => fila.id === activa.id)).toBe(true);
    expect(activasData.items.some((fila) => fila.id === inactiva.id)).toBe(false);

    const soloInactivas = await ejecutar(await token('Superusuario'), 'LIST_ZONES', {
      cityId: ciudadId,
      isActive: false,
    });
    const inactivasData = soloInactivas.json().data as { items: { id: number }[]; total: number };
    expect(inactivasData.total).toBe(await totalEnCiudad(false));
    expect(inactivasData.items.map((fila) => fila.id)).toContain(inactiva.id);
  });

  it('AC-003: pagina y rechaza pageSize por encima del máximo', async () => {
    await crearZona('Zona Pag 1');
    await crearZona('Zona Pag 2');
    await crearZona('Zona Pag 3');

    const total = await totalEnCiudad();
    const pagina1 = await ejecutar(await token('Pasajero'), 'LIST_ZONES', {
      cityId: ciudadId,
      page: 1,
      pageSize: 2,
    });
    const data1 = pagina1.json().data as {
      items: { id: number }[];
      page: number;
      pageSize: number;
      total: number;
    };
    expect(data1.page).toBe(1);
    expect(data1.pageSize).toBe(2);
    expect(data1.items).toHaveLength(Math.min(2, total));
    expect(data1.total).toBe(total);

    const pagina2 = await ejecutar(await token('Pasajero'), 'LIST_ZONES', {
      cityId: ciudadId,
      page: 2,
      pageSize: 2,
    });
    const data2 = pagina2.json().data as { items: { id: number }[]; page: number };
    expect(data2.page).toBe(2);
    expect(data2.items).toHaveLength(Math.min(2, Math.max(total - 2, 0)));

    const excesivo = await ejecutar(await token('Pasajero'), 'LIST_ZONES', {
      cityId: ciudadId,
      pageSize: 101,
    });
    expect(excesivo.statusCode).toBe(400);
    expect(excesivo.json().code).toBe('VALIDATION_ERROR');
  });

  it('AC-004: el Superusuario crea una zona activa y la fila queda en `zona`', async () => {
    const response = await ejecutar(await token('Superusuario'), 'CREATE_ZONE', {
      cityId: ciudadId,
      name: 'Zona Nueva',
    });

    expect(response.statusCode, response.body).toBe(200);
    const data = response.json().data as {
      id: number;
      name: string;
      isActive: boolean;
      createdAt: string;
      updatedAt: string;
    };
    expect(data.name).toBe('Zona Nueva');
    expect(data.isActive).toBe(true);
    expect(data.createdAt).toBeTruthy();
    expect(data.updatedAt).toBeTruthy();

    const fila = await db.query<{ nombre: string; activo: boolean }>(
      'SELECT nombre, activo FROM zona WHERE id = $1',
      [data.id],
    );
    expect(fila.rows[0]).toEqual({ nombre: 'Zona Nueva', activo: true });
  });

  it('AC-005: cityId inexistente → 404 NOT_FOUND y no inserta', async () => {
    const nombre = `Fantasma ${randomUUID().slice(0, 8)}`;
    const response = await ejecutar(await token('Superusuario'), 'CREATE_ZONE', {
      cityId: CIUDAD_INEXISTENTE,
      name: nombre,
    });

    expect(response.statusCode).toBe(404);
    expect(response.json().code).toBe('NOT_FOUND');
    expect(await existeZona(nombre)).toBe(false);
  });

  it('AC-006: nombre duplicado en la ciudad → 409 CONFLICT y no inserta', async () => {
    await crearZona('Zona Duplicada');
    const antes = await totalEnCiudad();

    const response = await ejecutar(await token('Superusuario'), 'CREATE_ZONE', {
      cityId: ciudadId,
      name: 'Zona Duplicada',
    });

    expect(response.statusCode).toBe(409);
    expect(response.json().code).toBe('CONFLICT');
    expect(await totalEnCiudad()).toBe(antes);
  });

  it('AC-007: EDIT_ZONE renombra y avanza updatedAt; zoneId inexistente → 404', async () => {
    const creada = await crearZona('Zona Original');
    const antes = await db.query<{ updated_at: Date }>(
      'SELECT updated_at FROM zona WHERE id = $1',
      [creada.id],
    );
    await new Promise((resolve) => setTimeout(resolve, 10));

    const response = await ejecutar(await token('Superusuario'), 'EDIT_ZONE', {
      zoneId: creada.id,
      name: 'Zona Renombrada',
    });
    expect(response.statusCode, response.body).toBe(200);
    const data = response.json().data as { name: string; updatedAt: string };
    expect(data.name).toBe('Zona Renombrada');

    const despues = await db.query<{ updated_at: Date }>(
      'SELECT updated_at FROM zona WHERE id = $1',
      [creada.id],
    );
    expect(despues.rows[0]!.updated_at.getTime()).toBeGreaterThan(
      antes.rows[0]!.updated_at.getTime(),
    );

    const inexistente = await ejecutar(await token('Superusuario'), 'EDIT_ZONE', {
      zoneId: 2_000_000_000,
      name: 'No Existe',
    });
    expect(inexistente.statusCode).toBe(404);
    expect(inexistente.json().code).toBe('NOT_FOUND');
  });

  it('AC-008: renombrar al nombre de otra zona de la ciudad → 409 CONFLICT', async () => {
    const primera = await crearZona('Zona Uno');
    const segunda = await crearZona('Zona Dos');

    const response = await ejecutar(await token('Superusuario'), 'EDIT_ZONE', {
      zoneId: segunda.id,
      name: 'Zona Uno',
    });
    expect(response.statusCode).toBe(409);
    expect(response.json().code).toBe('CONFLICT');

    const fila = await db.query<{ nombre: string }>('SELECT nombre FROM zona WHERE id = $1', [
      primera.id,
    ]);
    expect(fila.rows[0]!.nombre).toBe('Zona Uno');
  });

  it('AC-009: SET_ZONE_ACTIVE cambia la bandera sin borrar la fila; inexistente → 404', async () => {
    const creada = await crearZona('Zona Estado');
    await new Promise((resolve) => setTimeout(resolve, 10));

    const baja = await ejecutar(await token('Superusuario'), 'SET_ZONE_ACTIVE', {
      zoneId: creada.id,
      isActive: false,
    });
    expect(baja.statusCode, baja.body).toBe(200);
    expect((baja.json().data as { isActive: boolean }).isActive).toBe(false);

    const fila = await db.query<{ activo: boolean }>('SELECT activo FROM zona WHERE id = $1', [
      creada.id,
    ]);
    expect(fila.rowCount).toBe(1);
    expect(fila.rows[0]!.activo).toBe(false);

    const inexistente = await ejecutar(await token('Superusuario'), 'SET_ZONE_ACTIVE', {
      zoneId: 2_000_000_000,
      isActive: true,
    });
    expect(inexistente.statusCode).toBe(404);
    expect(inexistente.json().code).toBe('NOT_FOUND');
  });

  it('AC-010: un perfil sin permiso de administración recibe 403 y el BO no se ejecuta', async () => {
    let ejecuciones = 0;
    const original = app.security.executeMethod;
    app.security.executeMethod = async (...args) => {
      ejecuciones += 1;
      return original(...args);
    };
    try {
      const pasajero = await token('Pasajero');
      const casos = [
        { action: 'CREATE_ZONE', params: { cityId: ciudadId, name: 'Prohibida' } },
        { action: 'EDIT_ZONE', params: { zoneId: 1, name: 'Prohibida' } },
        { action: 'SET_ZONE_ACTIVE', params: { zoneId: 1, isActive: false } },
      ];
      for (const caso of casos) {
        const response = await ejecutar(pasajero, caso.action, caso.params);
        expect(response.statusCode, response.body).toBe(403);
        expect(response.json().code).toBe('FORBIDDEN');
      }
    } finally {
      app.security.executeMethod = original;
    }
    expect(ejecuciones).toBe(0);
  });

  it('AC-011: params que no cumplen el esquema Zod → 400 VALIDATION_ERROR', async () => {
    const admin = await token('Superusuario');
    const casos = [
      { action: 'LIST_ZONES', params: { pageSize: 101 } },
      { action: 'LIST_ZONES', params: { extra: true } },
      { action: 'CREATE_ZONE', params: { cityId: ciudadId, name: '' } },
      { action: 'CREATE_ZONE', params: { cityId: 1.5, name: 'X' } },
      { action: 'EDIT_ZONE', params: { zoneId: 1, name: '' } },
      { action: 'SET_ZONE_ACTIVE', params: { zoneId: 1, isActive: 'no' } },
    ];
    for (const caso of casos) {
      const response = await ejecutar(admin, caso.action, caso.params);
      expect(response.statusCode, `${caso.action} ${JSON.stringify(caso.params)}`).toBe(400);
      expect(response.json().code).toBe('VALIDATION_ERROR');
    }
  });
});

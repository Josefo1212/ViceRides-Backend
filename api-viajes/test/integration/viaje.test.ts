import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../../src/app.js';
import { loadConfig } from '../../src/config/env.js';
import { Database } from '../../src/database/Database.js';
import { createAuthClient, type AuthClient } from '../../src/grpc/AuthClient.js';
import { createCacheClient, type CacheClient } from '../../src/grpc/CacheClient.js';
import { createLogger } from '../../src/lib/logger.js';
import { createJwtVerifier, type JwtVerifier } from '../../src/services/JwtVerifier.js';
import type { TripItem } from '../../src/bo/Trips/Viaje.js';
import { startAuthDouble, type AuthDouble, type AuthDoubleUser } from '../support/auth.js';
import { permissionKey, startCacheDouble, type CacheDouble } from '../support/cache.js';

interface UsuarioFixture {
  readonly userId: string;
  readonly personaId: string;
  readonly email: string;
}

interface ZonaFixture {
  readonly id: number;
  readonly nombre: string;
}

interface FilaViaje {
  readonly id: string;
  readonly estado: string;
  readonly cancelado_por: string | null;
  readonly fecha_cancelacion: Date | null;
  readonly updated_at: Date;
}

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

const ACCIONES = [
  { action: 'REQUEST_TRIP', metodo: 'solicitarViaje' },
  { action: 'LIST_MY_TRIPS', metodo: 'listarMisViajes' },
  { action: 'GET_TRIP', metodo: 'obtenerViaje' },
  { action: 'CANCEL_TRIP', metodo: 'cancelarViaje' },
] as const;

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Integración de las cuatro `actions` de viaje (spec 013) contra la BD de
 * desarrollo (Neon, ADR-0001) con dobles gRPC reales en proceso (NFR-005).
 * Las fixtures crean sus propios usuarios/zonas: `api-viajes` nunca escribe en
 * `persona`/`usuario`/`perfil` ni en el catálogo RBAC (Art. 1.3).
 */
describe('viaje — POST /execute (integración)', () => {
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
  let zonaOrigen: ZonaFixture;
  let zonaDestino: ZonaFixture;
  let zonaInactiva: ZonaFixture;

  /** 0 = pasajero principal, 1 = otro pasajero, 2…4 = demanda. */
  const usuarios: UsuarioFixture[] = [];
  const zonaIds: number[] = [];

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

    const sufijo = randomUUID().slice(0, 8);
    const estado = await db.query<{ id: number }>(
      'INSERT INTO entidad_federal (nombre) VALUES ($1) RETURNING id',
      [`Estado Viaje IT ${sufijo}`],
    );
    estadoId = estado.rows[0]!.id;
    const ciudad = await db.query<{ id: number }>(
      'INSERT INTO ciudad (entidad_federal_id, nombre) VALUES ($1, $2) RETURNING id',
      [estadoId, `Ciudad Viaje IT ${sufijo}`],
    );
    ciudadId = ciudad.rows[0]!.id;

    const crearZona = async (nombre: string, activo = true): Promise<ZonaFixture> => {
      const fila = await db.query<ZonaFixture>(
        `INSERT INTO zona (ciudad_id, nombre, activo)
         VALUES ($1, $2, $3)
         RETURNING id, nombre`,
        [ciudadId, `${nombre} ${sufijo}`, activo],
      );
      const zona = fila.rows[0]!;
      zonaIds.push(zona.id);
      return zona;
    };
    zonaOrigen = await crearZona('Origen');
    zonaDestino = await crearZona('Destino');
    zonaInactiva = await crearZona('Inactiva', false);

    for (let i = 0; i < 5; i += 1) {
      const email = `viaje-${sufijo}-${i}@example.com`;
      const persona = await db.query<{ id: string }>(
        `INSERT INTO persona (cedula, nombres, apellidos, email, telefono, ciudad_id)
         VALUES ($1, $2, $3, $4, $5, $6)
         RETURNING id`,
        [`VJ-${sufijo}-${i}`, `Nombre${i} ${sufijo}`, 'Apellido', email, '555', ciudadId],
      );
      const personaId = persona.rows[0]!.id;
      const userId = randomUUID();
      await db.query(
        'INSERT INTO usuario (id, persona_id, username, password_hash) VALUES ($1, $2, $3, $4)',
        [userId, personaId, `vj_${sufijo}_${i}`, 'fixture-sin-login'],
      );
      usuarios.push({ userId, personaId, email });
    }

    const users = new Map<string, AuthDoubleUser>();
    for (const usuario of usuarios) users.set(usuario.userId, { email: usuario.email, active: true });

    const permisos = new Set<string>();
    for (const perfil of ['Pasajero', 'Superusuario']) {
      for (const { metodo } of ACCIONES) {
        permisos.add(permissionKey('Trips', 'Viaje', metodo, perfilPorNombre.get(perfil)!));
      }
    }

    authDouble = await startAuthDouble({ users });
    cacheDouble = await startCacheDouble({
      actions: new Map(
        ACCIONES.map(({ action, metodo }) => [
          action,
          { subsistema: 'Trips', clase: 'Viaje', metodo },
        ]),
      ),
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

    app = buildApp({ config, db, logger: logger(), cache, auth, jwtVerifier });
    app.security.refreshBo();
  });

  afterAll(async () => {
    await app.close();
    cache.close();
    auth.close();
    await cacheDouble.stop();
    await authDouble.stop();

    const userIds = usuarios.map((usuario) => usuario.userId);
    const personaIds = usuarios.map((usuario) => usuario.personaId);
    await db.query(
      `DELETE FROM viaje
       WHERE pasajero_usuario_id = ANY($1::uuid[]) OR origen_zona_id = ANY($2::int[])`,
      [userIds, zonaIds],
    );
    await db.query('DELETE FROM usuario WHERE id = ANY($1::uuid[])', [userIds]);
    await db.query('DELETE FROM persona WHERE id = ANY($1::uuid[])', [personaIds]);
    await db.query('DELETE FROM zona WHERE id = ANY($1::int[])', [zonaIds]);
    await db.query('DELETE FROM ciudad WHERE id = $1', [ciudadId]);
    await db.query('DELETE FROM entidad_federal WHERE id = $1', [estadoId]);
    await db.close();
  });

  const token = async (perfil: string, indice = 0) =>
    authDouble.signAccess({
      sub: usuarios[indice]!.userId,
      email: usuarios[indice]!.email,
      perfiles: [perfilPorNombre.get(perfil)!],
    });

  const ejecutar = (accessToken: string, action: string, params: Record<string, unknown> = {}) =>
    app.inject({
      method: 'POST',
      url: '/execute',
      headers: { authorization: `Bearer ${accessToken}` },
      payload: { action, params },
    });

  const principal = async () => token('Pasajero', 0);
  const datosSolicitud = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
    origenZonaId: zonaOrigen.id,
    destinoZonaId: zonaDestino.id,
    distanciaKm: 8.5,
    ...over,
  });

  /** Inserta un viaje directamente (fixture de estado) y devuelve su id. */
  const insertarViaje = async (
    indice: number,
    estado: string,
    origen: number = zonaOrigen.id,
  ): Promise<string> => {
    const fila = await db.query<{ id: string }>(
      `INSERT INTO viaje (
         pasajero_usuario_id, origen_zona_id, destino_zona_id,
         categoria_viaje, moneda, distancia_km,
         tarifa_base, multiplicador_demanda, monto_total, estado
       )
       VALUES ($1, $2, $3, 'ESTANDAR', 'USD', 5, 3.25, 1, 3.25, $4::estado_viaje_enum)
       RETURNING id`,
      [usuarios[indice]!.userId, origen, zonaDestino.id, estado],
    );
    return fila.rows[0]!.id;
  };

  const borrarViaje = async (id: string): Promise<void> => {
    await db.query('DELETE FROM viaje WHERE id = $1', [id]);
  };

  const filaDe = async (id: string): Promise<FilaViaje | undefined> => {
    const resultado = await db.query<FilaViaje>(
      `SELECT id, estado, cancelado_por, fecha_cancelacion, updated_at
       FROM viaje WHERE id = $1`,
      [id],
    );
    return resultado.rows[0];
  };

  const totalDe = async (indice: number): Promise<number> => {
    const resultado = await db.query<{ n: number }>(
      'SELECT count(*)::int AS n FROM viaje WHERE pasajero_usuario_id = $1',
      [usuarios[indice]!.userId],
    );
    return resultado.rows[0]!.n;
  };

  it('AC-001: REQUEST_TRIP devuelve REQUESTED y guarda el sub del JWT', async () => {
    const response = await ejecutar(await principal(), 'REQUEST_TRIP', datosSolicitud());
    expect(response.statusCode, response.body).toBe(200);
    expect(response.json().ok).toBe(true);

    const item = response.json().data as TripItem;
    expect(item).toMatchObject({
      passengerUserId: usuarios[0]!.userId,
      driverId: null,
      originZoneId: zonaOrigen.id,
      originZone: zonaOrigen.nombre,
      destinationZoneId: zonaDestino.id,
      destinationZone: zonaDestino.nombre,
      category: 'STANDARD',
      currency: 'USD',
      distanceKm: 8.5,
      baseFare: 7.53,
      demandMultiplier: 1,
      totalAmount: 7.53,
      status: 'REQUESTED',
      cancelledBy: null,
      rating: null,
      assignedAt: null,
      cancelledAt: null,
    });
    expect(item.createdAt).toBe(item.requestedAt);

    const fila = await filaDe(item.id);
    expect(fila?.estado).toBe('SOLICITADO');
    const guardada = await db.query<{ pasajero_usuario_id: string }>(
      'SELECT pasajero_usuario_id FROM viaje WHERE id = $1',
      [item.id],
    );
    expect(guardada.rows[0]?.pasajero_usuario_id).toBe(usuarios[0]!.userId);
    await borrarViaje(item.id);
  });

  it('AC-002/AC-003: tarifa determinista y una sola consulta de demanda por banda', async () => {
    const datos = datosSolicitud({ categoria: 'EXECUTIVE', moneda: 'USDT', distanciaKm: 10 });
    const primero = await ejecutar(await principal(), 'REQUEST_TRIP', datos);
    expect(primero.statusCode, primero.body).toBe(200);
    const item = primero.json().data as TripItem;
    expect(item).toMatchObject({
      category: 'EXECUTIVE',
      currency: 'USDT',
      baseFare: 12.5,
      demandMultiplier: 1,
      totalAmount: 12.5,
    });
    await borrarViaje(item.id);

    const demanda: string[] = [];
    for (const indice of [2, 3, 4]) {
      demanda.push(await insertarViaje(indice, 'SOLICITADO'));
    }
    const conDemanda = await ejecutar(await principal(), 'REQUEST_TRIP', datos);
    expect(conDemanda.statusCode, conDemanda.body).toBe(200);
    const conBanda = conDemanda.json().data as TripItem;
    expect(conBanda.baseFare).toBe(12.5);
    expect(conBanda.demandMultiplier).toBe(1.1);
    expect(conBanda.totalAmount).toBe(13.75);
    await borrarViaje(conBanda.id);
    for (const id of demanda) await borrarViaje(id);
  });

  it('AC-004: zona inexistente → 404, zona inactiva → 409, sin insertar', async () => {
    const antes = await totalDe(0);
    const inexistente = await ejecutar(
      await principal(),
      'REQUEST_TRIP',
      datosSolicitud({ origenZonaId: 2_000_000_000 }),
    );
    expect(inexistente.statusCode).toBe(404);
    expect(inexistente.json().code).toBe('NOT_FOUND');

    const inactiva = await ejecutar(
      await principal(),
      'REQUEST_TRIP',
      datosSolicitud({ destinoZonaId: zonaInactiva.id }),
    );
    expect(inactiva.statusCode).toBe(409);
    expect(inactiva.json().code).toBe('CONFLICT');
    expect(await totalDe(0)).toBe(antes);
  });

  it('AC-005/AC-007: params inválidos → 400 VALIDATION_ERROR sin tocar la BD', async () => {
    const antes = await totalDe(0);
    const casos: { action: string; params: Record<string, unknown> }[] = [
      { action: 'REQUEST_TRIP', params: datosSolicitud({ destinoZonaId: zonaOrigen.id }) },
      { action: 'REQUEST_TRIP', params: datosSolicitud({ distanciaKm: 0 }) },
      { action: 'REQUEST_TRIP', params: datosSolicitud({ distanciaKm: 500.01 }) },
      { action: 'REQUEST_TRIP', params: datosSolicitud({ distanciaKm: 8.123 }) },
      { action: 'REQUEST_TRIP', params: datosSolicitud({ categoria: 'LUXURY' }) },
      { action: 'REQUEST_TRIP', params: { ...datosSolicitud(), pasajeroUsuarioId: randomUUID() } },
      { action: 'LIST_MY_TRIPS', params: { pageSize: 101 } },
      { action: 'LIST_MY_TRIPS', params: { estado: 'SOLICITADO' } },
      { action: 'GET_TRIP', params: { tripId: 'no-uuid' } },
      { action: 'CANCEL_TRIP', params: {} },
    ];
    for (const caso of casos) {
      const response = await ejecutar(await principal(), caso.action, caso.params);
      expect(response.statusCode, `${caso.action} ${JSON.stringify(caso.params)}`).toBe(400);
      expect(response.json().code).toBe('VALIDATION_ERROR');
    }
    expect(await totalDe(0)).toBe(antes);
  });

  it('AC-006: un viaje activo del pasajero impide otro (409)', async () => {
    const activo = await insertarViaje(0, 'SOLICITADO');
    const antes = await totalDe(0);
    const response = await ejecutar(await principal(), 'REQUEST_TRIP', datosSolicitud());
    expect(response.statusCode, response.body).toBe(409);
    expect(response.json().code).toBe('CONFLICT');
    expect(await totalDe(0)).toBe(antes);
    await borrarViaje(activo);
  });

  it('AC-008: LIST_MY_TRIPS pagina, filtra y totales solo del pasajero del JWT', async () => {
    const cancelados = [
      await insertarViaje(0, 'CANCELADO'),
      await insertarViaje(0, 'CANCELADO'),
    ];
    await insertarViaje(0, 'COMPLETADO');
    const response = await ejecutar(await principal(), 'LIST_MY_TRIPS', {
      estado: 'CANCELLED',
      page: 1,
      pageSize: 2,
    });
    expect(response.statusCode, response.body).toBe(200);
    const datos = response.json().data as {
      items: TripItem[];
      page: number;
      pageSize: number;
      total: number;
    };
    expect(datos).toMatchObject({ page: 1, pageSize: 2, total: 2 });
    expect(datos.items).toHaveLength(2);
    expect(datos.items.every((item) => item.status === 'CANCELLED')).toBe(true);
    expect(datos.items.every((item) => item.passengerUserId === usuarios[0]!.userId)).toBe(true);
    expect(cancelados).toContain(datos.items[0]!.id);
    await db.query('DELETE FROM viaje WHERE pasajero_usuario_id = $1', [usuarios[0]!.userId]);
  });

  it('AC-009: los viajes ajenos no aparecen y GET_TRIP devuelve 404', async () => {
    const ajeno = await insertarViaje(1, 'COMPLETADO');
    const listado = await ejecutar(await principal(), 'LIST_MY_TRIPS', { pageSize: 100 });
    const datos = listado.json().data as { items: TripItem[] };
    expect(datos.items.some((item) => item.id === ajeno)).toBe(false);

    const detalle = await ejecutar(await principal(), 'GET_TRIP', { tripId: ajeno });
    expect(detalle.statusCode).toBe(404);
    expect(detalle.json().code).toBe('NOT_FOUND');
    await borrarViaje(ajeno);
  });

  it('AC-010: GET_TRIP devuelve el TripItem completo con nombres y enums traducidos', async () => {
    const id = await insertarViaje(0, 'COMPLETADO');
    const response = await ejecutar(await principal(), 'GET_TRIP', { tripId: id });
    expect(response.statusCode, response.body).toBe(200);
    const item = response.json().data as TripItem;
    expect(item).toMatchObject({
      id,
      passengerUserId: usuarios[0]!.userId,
      originZoneId: zonaOrigen.id,
      originZone: zonaOrigen.nombre,
      destinationZoneId: zonaDestino.id,
      destinationZone: zonaDestino.nombre,
      category: 'STANDARD',
      currency: 'USD',
      status: 'COMPLETED',
      cancelledBy: null,
    });
    expect(item.createdAt).toBe(item.requestedAt);
    expect(new Date(item.updatedAt).getTime()).toBeGreaterThan(0);
    await borrarViaje(id);

    const inexistente = await ejecutar(await principal(), 'GET_TRIP', { tripId: randomUUID() });
    expect(inexistente.statusCode).toBe(404);
  });

  it('AC-011: CANCEL_TRIP cancela por UPDATE y conserva la fila con marcas de agua', async () => {
    const solicitud = await ejecutar(await principal(), 'REQUEST_TRIP', datosSolicitud());
    const creado = solicitud.json().data as TripItem;
    await sleep(15);
    const response = await ejecutar(await principal(), 'CANCEL_TRIP', { tripId: creado.id });
    expect(response.statusCode, response.body).toBe(200);
    const cancelado = response.json().data as TripItem;
    expect(cancelado).toMatchObject({
      id: creado.id,
      status: 'CANCELLED',
      cancelledBy: 'PASSENGER',
    });
    expect(cancelado.cancelledAt).not.toBeNull();
    expect(new Date(cancelado.updatedAt).getTime()).toBeGreaterThan(
      new Date(creado.updatedAt).getTime(),
    );

    const fila = await filaDe(creado.id);
    expect(fila).toMatchObject({ estado: 'CANCELADO', cancelado_por: 'PASAJERO' });
    expect(fila?.fecha_cancelacion).not.toBeNull();
    await borrarViaje(creado.id);
  });

  it('AC-012: estados no cancelables → 409 sin cambiar ninguna columna', async () => {
    for (const estado of ['EN_CURSO', 'COMPLETADO', 'CANCELADO']) {
      const id = await insertarViaje(0, estado);
      const antes = await filaDe(id);
      const response = await ejecutar(await principal(), 'CANCEL_TRIP', { tripId: id });
      expect(response.statusCode, `${estado} ${response.body}`).toBe(409);
      expect(response.json().code).toBe('CONFLICT');
      expect(await filaDe(id)).toEqual(antes);
      await borrarViaje(id);
    }
  });

  it('AC-013: un perfil sin permiso recibe 403 y el BO no se ejecuta', async () => {
    let ejecuciones = 0;
    const original = app.security.executeMethod;
    app.security.executeMethod = async (...args) => {
      ejecuciones += 1;
      return original(...args);
    };
    try {
      const conductor = await token('Conductor', 0);
      for (const { action } of ACCIONES) {
        const response = await ejecutar(conductor, action, { tripId: randomUUID() });
        expect(response.statusCode, `${action} ${response.body}`).toBe(403);
        expect(response.json().code).toBe('FORBIDDEN');
      }
    } finally {
      app.security.executeMethod = original;
    }
    expect(ejecuciones).toBe(0);
  });

  it('AC-015: el doble resuelve las cuatro actions con reason OK para Pasajero', () => {
    const perfilPasajero = perfilPorNombre.get('Pasajero')!;
    const permitidas = cacheDouble.resolveCalls.filter((llamada) =>
      llamada.perfilIds.includes(perfilPasajero),
    );
    for (const { action } of ACCIONES) {
      expect(permitidas.some((llamada) => llamada.action === action)).toBe(true);
    }
  });
});

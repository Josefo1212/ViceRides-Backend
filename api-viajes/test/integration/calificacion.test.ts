import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { DriverRatingItem, RatingItem, RatingPage } from '../../src/bo/Trips/Calificacion.js';
import { buildApp } from '../../src/app.js';
import { loadConfig } from '../../src/config/env.js';
import { Database } from '../../src/database/Database.js';
import { createAuthClient, type AuthClient } from '../../src/grpc/AuthClient.js';
import { createCacheClient, type CacheClient } from '../../src/grpc/CacheClient.js';
import { createLogger } from '../../src/lib/logger.js';
import { createJwtVerifier, type JwtVerifier } from '../../src/services/JwtVerifier.js';
import { startAuthDouble, type AuthDouble, type AuthDoubleUser } from '../support/auth.js';
import { permissionKey, startCacheDouble, type CacheDouble } from '../support/cache.js';

const PASAJERO = ['Pasajero', 'Superusuario'] as const;
const OPERACION = ['OperadorFlota', 'Soporte', 'Superusuario'] as const;

const ACCIONES = [
  { action: 'GET_DRIVER_RATING', metodo: 'obtenerCalificacionConductor', perfiles: OPERACION },
  { action: 'LIST_MY_RATINGS', metodo: 'listarMisCalificaciones', perfiles: PASAJERO },
  { action: 'RATE_TRIP', metodo: 'calificarViaje', perfiles: PASAJERO },
] as const;

type Respuesta = {
  status: number;
  body: { ok?: boolean; data?: unknown; code?: string; detail?: string };
  raw: string;
};

interface UsuarioFixture {
  readonly userId: string;
  readonly personaId: string;
  readonly email: string;
}

type EstadoViaje = 'COMPLETADO' | 'SOLICITADO';

interface CacheRow {
  readonly suma_calificaciones: number;
  readonly total_calificaciones: number;
  readonly calificacion_promedio: string;
  readonly updated_at: Date;
}

/**
 * Integración HTTP de `016-calificaciones` contra la BD de desarrollo (Neon,
 * ADR-0001) con dobles gRPC reales en proceso. Las fixtures escriben identidad
 * como administrador de la BD; `api-viajes` solo escribe `viaje` y `conductor`.
 * La limpieza es baja lógica: nada de `DELETE` sobre entidades leídas por ETL
 * (Art. 2.4, 6.1, 6.2, 8.1).
 */
describe('calificaciones con BD real y dobles gRPC (integración 016)', () => {
  let db: Database;
  let authDouble: AuthDouble;
  let cacheDouble: CacheDouble;
  let auth: AuthClient;
  let cache: CacheClient;
  let jwtVerifier: JwtVerifier;
  let app: ReturnType<typeof buildApp>;

  let perfilPorNombre: Map<string, number>;
  let zonaOrigen: number;
  let zonaDestino: number;
  let conductorId: string;
  let sufijo: string;
  let viajePrincipal: string;
  let viajeSegundo: string;
  let viajeAjeno: string;
  let viajeNoCompletado: string;
  let viajePara403: string;
  let pasajero: UsuarioFixture;
  let otroPasajero: UsuarioFixture;
  let operador: UsuarioFixture;
  let tokenPasajero: string;
  let tokenOtro: string;
  let tokenOperador: string;

  const zonaIds: number[] = [];
  const viajeIds: string[] = [];
  const usuarioIds: string[] = [];
  const logger = () => createLogger({ level: 'silent', serviceName: 'api-viajes-test' });

  const crearViaje = async (
    pasajeroUsuarioId: string,
    estado: EstadoViaje,
    asignadoA: string | null = conductorId,
  ): Promise<string> => {
    const resultado = await db.query<{ id: string }>(
      `INSERT INTO viaje (
         pasajero_usuario_id, conductor_id, origen_zona_id, destino_zona_id, categoria_viaje,
         moneda, distancia_km, tarifa_base, multiplicador_demanda, monto_total, estado,
         fecha_solicitud, fecha_inicio, fecha_fin, updated_at
       )
       VALUES (
         $1, $2, $3, $4, 'ESTANDAR', 'USD', 5.00, 10.00, 1.00, 10.00,
         $5::estado_viaje_enum, now() - interval '1 hour',
         CASE WHEN $5::estado_viaje_enum = 'COMPLETADO'
              THEN now() - interval '1 hour' END,
         CASE WHEN $5::estado_viaje_enum = 'COMPLETADO' THEN now() END,
         now()
       )
       RETURNING id`,
      [pasajeroUsuarioId, asignadoA, zonaOrigen, zonaDestino, estado],
    );
    const id = resultado.rows[0]!.id;
    viajeIds.push(id);
    return id;
  };

  const ejecutar = async (
    accessToken: string,
    action: string,
    params: Record<string, unknown> = {},
  ): Promise<Respuesta> => {
    const response = await app.inject({
      method: 'POST',
      url: '/execute',
      headers: { authorization: `Bearer ${accessToken}` },
      payload: { action, params },
    });
    return {
      status: response.statusCode,
      body: response.json() as Respuesta['body'],
      raw: response.body,
    };
  };

  const calificar = async (
    accessToken: string,
    tripId: string,
    rating: number,
  ): Promise<Respuesta> => await ejecutar(accessToken, 'RATE_TRIP', { tripId, rating });

  const detalle = (respuesta: Respuesta): string | undefined => respuesta.body.detail;
  const datos = <T>(respuesta: Respuesta): T => respuesta.body.data as T;

  const cacheDelConductor = async (): Promise<CacheRow> => {
    const resultado = await db.query<CacheRow>(
      `SELECT suma_calificaciones, total_calificaciones, calificacion_promedio, updated_at
       FROM conductor WHERE id = $1`,
      [conductorId],
    );
    return resultado.rows[0]!;
  };

  const viajePorId = async (id: string) => {
    const resultado = await db.query<{
      estado: string;
      calificacion_viaje: number | null;
      updated_at: Date;
    }>('SELECT estado, calificacion_viaje, updated_at FROM viaje WHERE id = $1', [id]);
    return resultado.rows[0]!;
  };

  const contar = async (sql: string, params: unknown[] = []): Promise<number> => {
    const resultado = await db.query<{ n: number }>(sql, params);
    return resultado.rows[0]!.n;
  };

  beforeAll(async () => {
    const config = loadConfig();
    db = new Database(config);
    const perfiles = await db.query<{ id: number; nombre_perfil: string }>(
      'SELECT id, nombre_perfil FROM perfil',
    );
    perfilPorNombre = new Map(perfiles.rows.map((fila) => [fila.nombre_perfil, fila.id]));

    sufijo = randomUUID().slice(0, 8);
    const entidad = await db.query<{ id: number }>(
      'INSERT INTO entidad_federal (nombre) VALUES ($1) RETURNING id',
      [`Calificaciones IT ${sufijo}`],
    );
    const ciudad = await db.query<{ id: number }>(
      'INSERT INTO ciudad (entidad_federal_id, nombre) VALUES ($1, $2) RETURNING id',
      [entidad.rows[0]!.id, `Ciudad Calificaciones IT ${sufijo}`],
    );
    for (const nombre of ['Origen', 'Destino']) {
      const zona = await db.query<{ id: number }>(
        'INSERT INTO zona (ciudad_id, nombre, activo) VALUES ($1, $2, true) RETURNING id',
        [ciudad.rows[0]!.id, `${nombre} Calificaciones IT ${sufijo}`],
      );
      zonaIds.push(zona.rows[0]!.id);
    }
    [zonaOrigen, zonaDestino] = zonaIds as [number, number];

    const usuarios: UsuarioFixture[] = [];
    const users = new Map<string, AuthDoubleUser>();
    for (let i = 0; i < 4; i += 1) {
      const email = `calificaciones-${sufijo}-${i}@example.com`;
      const persona = await db.query<{ id: string }>(
        `INSERT INTO persona (cedula, nombres, apellidos, email, telefono, ciudad_id)
         VALUES ($1, $2, 'Apellido', $3, '555', $4) RETURNING id`,
        [`CAL-${sufijo}-${i}`, `Nombre${i}`, email, ciudad.rows[0]!.id],
      );
      const personaId = persona.rows[0]!.id;
      const userId = randomUUID();
      await db.query(
        'INSERT INTO usuario (id, persona_id, username, password_hash) VALUES ($1, $2, $3, $4)',
        [userId, personaId, `calificaciones_${sufijo}_${i}`, 'fixture-sin-login'],
      );
      usuarios.push({ userId, personaId, email });
      usuarioIds.push(userId);
      users.set(userId, { email, personaId, active: true });
    }
    [pasajero, otroPasajero, operador] = usuarios as [
      UsuarioFixture,
      UsuarioFixture,
      UsuarioFixture,
    ];

    const conductor = await db.query<{ id: string }>(
      `INSERT INTO conductor (
         persona_id, licencia, suma_calificaciones, total_calificaciones, calificacion_promedio
       )
       VALUES ($1, $2, 0, 0, 5.00) RETURNING id`,
      [usuarios[3]!.personaId, `LIC-CAL-${sufijo}`],
    );
    conductorId = conductor.rows[0]!.id;

    viajePrincipal = await crearViaje(pasajero.userId, 'COMPLETADO');
    viajeSegundo = await crearViaje(pasajero.userId, 'COMPLETADO');
    viajePara403 = await crearViaje(pasajero.userId, 'COMPLETADO');
    viajeAjeno = await crearViaje(otroPasajero.userId, 'COMPLETADO');
    viajeNoCompletado = await crearViaje(pasajero.userId, 'SOLICITADO');

    const permisos = new Set<string>();
    for (const { metodo, perfiles: nombres } of ACCIONES) {
      for (const nombre of nombres) {
        permisos.add(permissionKey('Trips', 'Calificacion', metodo, perfilPorNombre.get(nombre)!));
      }
    }

    authDouble = await startAuthDouble({ users });
    cacheDouble = await startCacheDouble({
      actions: new Map(
        ACCIONES.map(({ action, metodo }) => [
          action,
          { subsistema: 'Trips', clase: 'Calificacion', metodo },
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

    const token = async (usuario: UsuarioFixture, perfil: string): Promise<string> =>
      await authDouble.signAccess({
        sub: usuario.userId,
        email: usuario.email,
        perfiles: [perfilPorNombre.get(perfil)!],
      });
    tokenPasajero = await token(pasajero, 'Pasajero');
    tokenOtro = await token(otroPasajero, 'Pasajero');
    tokenOperador = await token(operador, 'OperadorFlota');
  });

  afterAll(async () => {
    await app.close();
    cache.close();
    auth.close();
    await cacheDouble.stop();
    await authDouble.stop();

    // Baja lógica: notas, viajes, conductor e identidad se conservan para el ETL.
    await db.query(
      `UPDATE viaje
       SET estado = 'CANCELADO'::estado_viaje_enum,
           cancelado_por = 'SISTEMA'::cancelado_por_enum,
           fecha_cancelacion = now(), updated_at = now()
       WHERE id = ANY($1::uuid[])`,
      [viajeIds],
    );
    await db.query('UPDATE conductor SET activo = false, updated_at = now() WHERE id = $1', [
      conductorId,
    ]);
    await db.query('UPDATE zona SET activo = false, updated_at = now() WHERE id = ANY($1::int[])', [
      zonaIds,
    ]);
    await db.query(
      'UPDATE usuario SET activo = false, updated_at = now() WHERE id = ANY($1::uuid[])',
      [usuarioIds],
    );
    await db.close();
  });

  it('AC-001…AC-004/AC-006/AC-009: alta terminal con caché recalculada y marca de agua', async () => {
    const viajeAntes = await viajePorId(viajePrincipal);
    const cacheAntes = await cacheDelConductor();

    const respuesta = await calificar(tokenPasajero, viajePrincipal, 5);
    const nota = datos<RatingItem>(respuesta);

    expect(respuesta.status).toBe(200);
    expect(respuesta.body.ok).toBe(true);
    expect(nota).toMatchObject({
      tripId: viajePrincipal,
      rating: 5,
      driverId: conductorId,
      averageRating: '5.00',
    });
    expect(typeof nota.ratedAt).toBe('string');
    expect(new Date(nota.ratedAt).getTime()).toBeGreaterThanOrEqual(
      new Date(viajeAntes.updated_at).getTime(),
    );

    const viajeDespues = await viajePorId(viajePrincipal);
    expect(viajeDespues.calificacion_viaje).toBe(5);
    expect(viajeDespues.estado).toBe('COMPLETADO');
    expect(new Date(viajeDespues.updated_at).getTime()).toBeGreaterThan(
      new Date(viajeAntes.updated_at).getTime(),
    );

    const cacheDespues = await cacheDelConductor();
    expect(cacheDespues).toMatchObject({ suma_calificaciones: 5, total_calificaciones: 1 });
    expect(cacheDespues.calificacion_promedio).toBe('5.00');
    expect(new Date(cacheDespues.updated_at).getTime()).toBeGreaterThan(
      new Date(cacheAntes.updated_at).getTime(),
    );
  });

  it('AC-002/AC-003: el segundo intento responde 409 y no altera la caché', async () => {
    const antes = await cacheDelConductor();
    const respuesta = await calificar(tokenPasajero, viajePrincipal, 4);
    const despues = await cacheDelConductor();

    expect(respuesta.status).toBe(409);
    expect(respuesta.body.code).toBe('CONFLICT');
    expect(detalle(respuesta)).toBe('RATING_ALREADY_EXISTS');
    expect(despues).toEqual(antes);
  });

  it('AC-001: viaje ajeno responde 404 sin escribir', async () => {
    const respuesta = await calificar(tokenPasajero, viajeAjeno, 5);
    expect(respuesta.status).toBe(404);
    expect(respuesta.body.code).toBe('NOT_FOUND');
    expect((await viajePorId(viajeAjeno)).calificacion_viaje).toBeNull();
  });

  it('AC-003: un viaje no COMPLETADO responde 409 INVALID_TRIP_STATE', async () => {
    const respuesta = await calificar(tokenPasajero, viajeNoCompletado, 5);
    expect(respuesta.status).toBe(409);
    expect(detalle(respuesta)).toBe('INVALID_TRIP_STATE');
    expect((await viajePorId(viajeNoCompletado)).calificacion_viaje).toBeNull();
  });

  it('AC-006: dos notas del mismo conductor recalculan suma, total y promedio', async () => {
    const respuesta = await calificar(tokenPasajero, viajeSegundo, 3);
    const nota = datos<RatingItem>(respuesta);

    expect(respuesta.status).toBe(200);
    expect(nota.averageRating).toBe('4.00');
    const cache = await cacheDelConductor();
    expect(cache).toMatchObject({ suma_calificaciones: 8, total_calificaciones: 2 });
    expect(cache.calificacion_promedio).toBe('4.00');
    expect(
      await contar(
        'SELECT count(*)::int AS n FROM viaje WHERE conductor_id = $1 AND calificacion_viaje IS NOT NULL',
        [conductorId],
      ),
    ).toBe(2);
  });

  it('AC-010: listado propio paginado, con zonas y promedio como cadena', async () => {
    const primera = await ejecutar(tokenPasajero, 'LIST_MY_RATINGS', { page: 1, pageSize: 1 });
    const pagina = datos<RatingPage>(primera);

    expect(primera.status).toBe(200);
    expect(pagina).toMatchObject({ page: 1, pageSize: 1, total: 2 });
    expect(pagina.items).toHaveLength(1);
    expect(pagina.items[0]).toMatchObject({
      tripId: viajeSegundo,
      rating: 3,
      driverId: conductorId,
      averageRating: '4.00',
      originZone: expect.stringContaining('Origen Calificaciones IT') as unknown as string,
    });
    expect(typeof pagina.items[0]?.requestedAt).toBe('string');
    expect(typeof pagina.items[0]?.completedAt).toBe('string');

    const segunda = await ejecutar(tokenPasajero, 'LIST_MY_RATINGS', { page: 2, pageSize: 1 });
    expect(datos<RatingPage>(segunda).items[0]?.tripId).toBe(viajePrincipal);

    const ajena = await ejecutar(tokenOtro, 'LIST_MY_RATINGS');
    expect(datos<RatingPage>(ajena)).toMatchObject({ total: 0, items: [] });
  });

  it('AC-011/AC-006: el detalle expone solo la caché agregada del conductor', async () => {
    const respuesta = await ejecutar(tokenOperador, 'GET_DRIVER_RATING', {
      driverId: conductorId,
    });
    expect(respuesta.status).toBe(200);
    expect(datos<DriverRatingItem>(respuesta)).toEqual({
      driverId: conductorId,
      sum: 8,
      total: 2,
      averageRating: '4.00',
    });

    const inexistente = await ejecutar(tokenOperador, 'GET_DRIVER_RATING', {
      driverId: randomUUID(),
    });
    expect(inexistente.status).toBe(404);
    expect(inexistente.body.code).toBe('NOT_FOUND');
  });

  it('AC-012: perfiles sin permiso responden 403 sin ejecutar el BO', async () => {
    const sinCalificar = await calificar(tokenOperador, viajePara403, 5);
    expect(sinCalificar.status).toBe(403);
    expect(sinCalificar.body.code).toBe('FORBIDDEN');
    expect((await viajePorId(viajePara403)).calificacion_viaje).toBeNull();

    const sinListar = await ejecutar(tokenOperador, 'LIST_MY_RATINGS');
    expect(sinListar.status).toBe(403);
    expect(sinListar.body.code).toBe('FORBIDDEN');

    const sinDetalle = await ejecutar(tokenPasajero, 'GET_DRIVER_RATING', {
      driverId: conductorId,
    });
    expect(sinDetalle.status).toBe(403);
    expect(sinDetalle.body.code).toBe('FORBIDDEN');
  });

  it('AC-015: las entidades leídas por el ETL siguen vivas y no se borraron', async () => {
    expect(
      await contar('SELECT count(*)::int AS n FROM viaje WHERE id = ANY($1::uuid[])', [viajeIds]),
    ).toBe(viajeIds.length);
    expect(
      await contar('SELECT count(*)::int AS n FROM conductor WHERE id = $1', [conductorId]),
    ).toBe(1);
    expect(
      await contar('SELECT count(*)::int AS n FROM usuario WHERE id = ANY($1::uuid[])', [
        usuarioIds,
      ]),
    ).toBe(usuarioIds.length);
    expect(
      await contar(
        'SELECT count(*)::int AS n FROM viaje WHERE calificacion_viaje IS NOT NULL AND conductor_id = $1',
        [conductorId],
      ),
    ).toBe(2);
  });
});

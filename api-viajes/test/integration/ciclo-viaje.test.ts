import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { TripItem } from '../../src/bo/Trips/Viaje.js';
import { buildApp } from '../../src/app.js';
import { loadConfig } from '../../src/config/env.js';
import { Database } from '../../src/database/Database.js';
import { createAuthClient, type AuthClient } from '../../src/grpc/AuthClient.js';
import { createCacheClient, type CacheClient } from '../../src/grpc/CacheClient.js';
import type { TripEvent } from '../../src/lib/events.js';
import { createLogger } from '../../src/lib/logger.js';
import { createJwtVerifier, type JwtVerifier } from '../../src/services/JwtVerifier.js';
import { startAuthDouble, type AuthDouble, type AuthDoubleUser } from '../support/auth.js';
import { permissionKey, startCacheDouble, type CacheDouble } from '../support/cache.js';

/**
 * Integración del ciclo completo de `014` contra la BD de desarrollo (Neon,
 * ADR-0001) con dobles gRPC **reales** en proceso y un cliente WebSocket real.
 * Las fixtures escriben identidad como administrador de la BD; `api-viajes`
 * nunca escribe en `persona`/`usuario`/RBAC (Art. 1.3). Sin contenedores.
 */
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
  { action: 'REQUEST_TRIP', metodo: 'solicitarViaje', clase: 'Viaje' },
  { action: 'LIST_MY_TRIPS', metodo: 'listarMisViajes', clase: 'Viaje' },
  { action: 'GET_TRIP', metodo: 'obtenerViaje', clase: 'Viaje' },
  { action: 'CANCEL_TRIP', metodo: 'cancelarViaje', clase: 'Viaje' },
  { action: 'LIST_MY_DRIVER_TRIPS', metodo: 'listarViajesConductor', clase: 'Viaje' },
  { action: 'START_TRIP', metodo: 'iniciarViaje', clase: 'Viaje' },
  { action: 'END_TRIP', metodo: 'finalizarViaje', clase: 'Viaje' },
  { action: 'CANCEL_TRIP_BY_DRIVER', metodo: 'cancelarPorConductor', clase: 'Viaje' },
  { action: 'CANCEL_TRIP_BY_SYSTEM', metodo: 'cancelarPorSistema', clase: 'Viaje' },
] as const;

interface UsuarioFixture {
  readonly userId: string;
  readonly personaId: string;
  readonly email: string;
}

interface ClienteWS {
  readonly socket: WebSocket;
  readonly eventos: TripEvent[];
  readonly cierre: Promise<number>;
}

const esperar = async (condicion: () => boolean, ms = 3000): Promise<void> => {
  const inicio = Date.now();
  while (!condicion()) {
    if (Date.now() - inicio > ms) throw new Error('timeout esperando al WS/BO');
    await new Promise<void>((resolve) => setTimeout(resolve, 5));
  }
};

describe('ciclo de viaje completo con WS real (integración 014)', () => {
  let db: Database;
  let authDouble: AuthDouble;
  let cacheDouble: CacheDouble;
  let auth: AuthClient;
  let cache: CacheClient;
  let jwtVerifier: JwtVerifier;
  let app: ReturnType<typeof buildApp>;
  let url: string;

  let perfilPorNombre: Map<string, number>;
  let ciudadId: number;
  let zonaOrigen: number;
  let zonaDestino: number;
  let conductorId: string;
  let estadoId: number;
  const zonaIds: number[] = [];
  const viajeIds: string[] = [];
  /** 0 = pasajero, 1 = conductor, 2 = otro pasajero, 3 = operador. */
  const usuarios: UsuarioFixture[] = [];
  const abiertos: WebSocket[] = [];

  const logger = () => createLogger({ level: 'silent', serviceName: 'api-viajes-test' });

  beforeAll(async () => {
    const config = loadConfig();
    db = new Database(config);
    const perfiles = await db.query<{ id: number; nombre_perfil: string }>(
      'SELECT id, nombre_perfil FROM perfil',
    );
    perfilPorNombre = new Map(perfiles.rows.map((fila) => [fila.nombre_perfil, fila.id]));

    const sufijo = randomUUID().slice(0, 8);
    const estado = await db.query<{ id: number }>(
      'INSERT INTO entidad_federal (nombre) VALUES ($1) RETURNING id',
      [`Ciclo IT ${sufijo}`],
    );
    estadoId = estado.rows[0]!.id;
    const ciudad = await db.query<{ id: number }>(
      'INSERT INTO ciudad (entidad_federal_id, nombre) VALUES ($1, $2) RETURNING id',
      [estadoId, `Ciudad Ciclo IT ${sufijo}`],
    );
    ciudadId = ciudad.rows[0]!.id;

    for (const nombre of ['Origen', 'Destino']) {
      const zona = await db.query<{ id: number }>(
        'INSERT INTO zona (ciudad_id, nombre, activo) VALUES ($1, $2, true) RETURNING id',
        [ciudadId, `${nombre} ${sufijo}`],
      );
      zonaIds.push(zona.rows[0]!.id);
    }
    [zonaOrigen, zonaDestino] = zonaIds as [number, number];

    const users = new Map<string, AuthDoubleUser>();
    for (let i = 0; i < 4; i += 1) {
      const email = `ciclo-${sufijo}-${i}@example.com`;
      const persona = await db.query<{ id: string }>(
        `INSERT INTO persona (cedula, nombres, apellidos, email, telefono, ciudad_id)
         VALUES ($1, $2, 'Apellido', $3, '555', $4) RETURNING id`,
        [`CIC-${sufijo}-${i}`, `Nombre${i}`, email, ciudadId],
      );
      const personaId = persona.rows[0]!.id;
      const userId = randomUUID();
      await db.query(
        'INSERT INTO usuario (id, persona_id, username, password_hash) VALUES ($1, $2, $3, $4)',
        [userId, personaId, `ciclo_${sufijo}_${i}`, 'fixture-sin-login'],
      );
      usuarios.push({ userId, personaId, email });
      users.set(userId, { email, personaId, active: true, ciudadId });
    }

    const conductor = await db.query<{ id: string }>(
      `INSERT INTO conductor (persona_id, licencia, calificacion_promedio)
       VALUES ($1, $2, 5.00) RETURNING id`,
      [usuarios[1]!.personaId, `LIC-CIC-${sufijo}`],
    );
    conductorId = conductor.rows[0]!.id;
    await db.query(
      `INSERT INTO vehiculo (conductor_id, marca, modelo, anio, placa, color, tipo_vehiculo, activo)
       VALUES ($1, 'Toyota', 'Corolla', 2024, $2, 'Blanco', 'CARRO', true)`,
      [conductorId, `PLA-${sufijo}`],
    );

    const permisos = new Set<string>();
    const conceder = (accion: string, nombres: readonly string[]): void => {
      const def = ACCIONES.find((entry) => entry.action === accion);
      for (const nombre of nombres) {
        permisos.add(
          permissionKey(
            'Trips',
            def?.clase ?? 'Viaje',
            def?.metodo ?? '',
            perfilPorNombre.get(nombre)!,
          ),
        );
      }
    };
    const pasajeros = ['Pasajero', 'Superusuario'];
    const conductores = ['Conductor', 'Superusuario'];
    for (const accion of ['REQUEST_TRIP', 'LIST_MY_TRIPS', 'GET_TRIP', 'CANCEL_TRIP'])
      conceder(accion, pasajeros);
    for (const accion of [
      'LIST_MY_DRIVER_TRIPS',
      'START_TRIP',
      'END_TRIP',
      'CANCEL_TRIP_BY_DRIVER',
    ])
      conceder(accion, conductores);
    conceder('CANCEL_TRIP_BY_SYSTEM', ['Superusuario', 'OperadorFlota', 'Soporte']);
    for (const nombre of PERFILES) {
      permisos.add(permissionKey('Trips', 'Contexto', 'miContexto', perfilPorNombre.get(nombre)!));
    }

    authDouble = await startAuthDouble({ users });
    cacheDouble = await startCacheDouble({
      actions: new Map([
        ...ACCIONES.map(({ action, metodo, clase }) => [
          action,
          { subsistema: 'Trips', clase, metodo },
        ]),
        ['GET_MY_CONTEXT', { subsistema: 'Trips', clase: 'Contexto', metodo: 'miContexto' }],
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

    app = buildApp({ config, db, logger: logger(), cache, auth, jwtVerifier });
    app.security.refreshBo();
    const address = await app.listen({ host: '127.0.0.1', port: 0 });
    url = address.replace('http://', 'ws://') + '/ws/viajes';
  });

  afterAll(async () => {
    for (const socket of abiertos) if (socket.readyState === 1) socket.close();
    await app.close();
    cache.close();
    auth.close();
    await cacheDouble.stop();
    await authDouble.stop();

    const userIds = usuarios.map((usuario) => usuario.userId);
    const personaIds = usuarios.map((usuario) => usuario.personaId);
    await db.query('DELETE FROM viaje WHERE id = ANY($1::uuid[])', [viajeIds]);
    await db.query('DELETE FROM vehiculo WHERE conductor_id = $1', [conductorId]);
    await db.query('DELETE FROM conductor WHERE id = $1', [conductorId]);
    await db.query('DELETE FROM usuario WHERE id = ANY($1::uuid[])', [userIds]);
    await db.query('DELETE FROM persona WHERE id = ANY($1::uuid[])', [personaIds]);
    await db.query('DELETE FROM zona WHERE id = ANY($1::int[])', [zonaIds]);
    await db.query('DELETE FROM ciudad WHERE id = $1', [ciudadId]);
    await db.query('DELETE FROM entidad_federal WHERE id = $1', [estadoId]);
    await db.close();
  });

  const token = async (perfil: string, indice: number) =>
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

  const conectar = async (perfil: string, indice: number): Promise<ClienteWS> => {
    const accessToken = await token(perfil, indice);
    const socket = new WebSocket(url, ['bearer', accessToken]);
    abiertos.push(socket);
    const eventos: TripEvent[] = [];
    socket.addEventListener('message', (evento) => {
      eventos.push(JSON.parse(String(evento.data)) as TripEvent);
    });
    const cierre = new Promise<number>((resolve) => {
      socket.addEventListener('close', (evento) => resolve(evento.code), { once: true });
    });
    const antes = cacheDouble.resolveCalls.filter(
      (llamada) => llamada.action === 'GET_MY_CONTEXT',
    ).length;
    await new Promise<void>((resolve, reject) => {
      socket.addEventListener('open', () => resolve(), { once: true });
      socket.addEventListener('error', () => reject(new Error('upgrade WS rechazado')), {
        once: true,
      });
    });
    await esperar(
      () =>
        cacheDouble.resolveCalls.filter((llamada) => llamada.action === 'GET_MY_CONTEXT').length ===
        antes + 1,
    );
    return { socket, eventos, cierre };
  };

  const esperarEvento = async (cliente: ClienteWS, event: string): Promise<TripEvent> => {
    await esperar(() => cliente.eventos.some((entrada) => entrada.event === event));
    return cliente.eventos.find((entrada) => entrada.event === event)!;
  };

  const limpiar = (...clientes: ClienteWS[]): void => {
    for (const cliente of clientes) cliente.eventos.length = 0;
  };

  const solicitar = async (): Promise<TripItem> => {
    const respuesta = await ejecutar(await token('Pasajero', 0), 'REQUEST_TRIP', {
      origenZonaId: zonaOrigen,
      destinoZonaId: zonaDestino,
      distanciaKm: 8.5,
    });
    expect(respuesta.statusCode, respuesta.body).toBe(200);
    const item = respuesta.json().data as TripItem;
    viajeIds.push(item.id);
    return item;
  };

  it('AC-001…AC-004/AC-014/AC-015: auto-dispatch y eventos solo en las salas propias', async () => {
    const pasajero = await conectar('Pasajero', 0);
    const conductor = await conectar('Conductor', 1);
    const ajeno = await conectar('Pasajero', 2);

    const item = await solicitar();
    expect(item.driverId).toBe(conductorId);
    expect(item.assignedAt).not.toBeNull();
    expect(item.status).toBe('REQUESTED');
    expect(new Date(item.updatedAt).getTime()).toBeGreaterThanOrEqual(
      new Date(item.requestedAt).getTime(),
    );

    await esperarEvento(pasajero, 'trip.requested');
    const asignadoPasajero = await esperarEvento(pasajero, 'trip.assigned');
    const asignadoConductor = await esperarEvento(conductor, 'trip.assigned');
    expect(asignadoPasajero.tripId).toBe(item.id);
    expect(asignadoConductor.data.driverId).toBe(conductorId);
    expect(asignadoConductor.requestId).not.toBe('');
    expect(typeof asignadoConductor.at).toBe('string');
    expect(ajeno.eventos).toHaveLength(0);
  });

  it('AC-002: sin conductor compatible responde 200 con driverId null', async () => {
    const respuesta = await ejecutar(await token('Pasajero', 2), 'REQUEST_TRIP', {
      origenZonaId: zonaOrigen,
      destinoZonaId: zonaDestino,
      distanciaKm: 5,
      categoria: 'MOTO',
    });
    expect(respuesta.statusCode, respuesta.body).toBe(200);
    const item = respuesta.json().data as TripItem;
    viajeIds.push(item.id);
    expect(item.status).toBe('REQUESTED');
    expect(item.driverId).toBeNull();
    expect(item.assignedAt).toBeNull();
  });

  it('AC-005: LIST_MY_DRIVER_TRIPS solo devuelve los viajes del conductor del JWT', async () => {
    const respuesta = await ejecutar(await token('Conductor', 1), 'LIST_MY_DRIVER_TRIPS', {
      page: 1,
      pageSize: 20,
    });
    expect(respuesta.statusCode, respuesta.body).toBe(200);
    const data = respuesta.json().data;
    expect(data.total).toBeGreaterThanOrEqual(1);
    expect(data.items.every((entry: TripItem) => entry.driverId === conductorId)).toBe(true);

    const sinPermiso = await ejecutar(await token('Pasajero', 0), 'LIST_MY_DRIVER_TRIPS');
    expect(sinPermiso.statusCode).toBe(403);

    const sinConductor = await ejecutar(await token('Superusuario', 0), 'LIST_MY_DRIVER_TRIPS');
    expect(sinConductor.statusCode).toBe(404);
  });

  it('AC-006/AC-008/AC-013/AC-017: START_TRIP es atómico y el 409 no publica', async () => {
    const pasajero = await conectar('Pasajero', 0);
    const item = viajeIds[0]!;
    await esperar(
      () =>
        cacheDouble.resolveCalls.filter((llamada) => llamada.action === 'GET_MY_CONTEXT').length >=
        4,
    );
    limpiar(pasajero);
    const tokenConductor = await token('Conductor', 1);
    const anterior = await db.query<{ updated_at: Date }>(
      'SELECT updated_at FROM viaje WHERE id = $1',
      [item],
    );
    await new Promise<void>((resolve) => setTimeout(resolve, 20));

    const uno = await ejecutar(tokenConductor, 'START_TRIP', { tripId: item });
    const dos = await ejecutar(tokenConductor, 'START_TRIP', { tripId: item });
    expect([uno.statusCode, dos.statusCode].sort()).toEqual([200, 409]);
    const started = await esperarEvento(pasajero, 'trip.started');
    expect(started.data.status).toBe('IN_PROGRESS');
    expect(pasajero.eventos.filter((entrada) => entrada.event === 'trip.started')).toHaveLength(1);

    const fila = await db.query<{
      estado: string;
      fecha_inicio: Date | null;
      updated_at: Date;
    }>('SELECT estado, fecha_inicio, updated_at FROM viaje WHERE id = $1', [item]);
    expect(fila.rows[0]?.estado).toBe('EN_CURSO');
    expect(fila.rows[0]?.fecha_inicio).not.toBeNull();
    expect(fila.rows[0]!.updated_at.getTime()).toBeGreaterThan(
      anterior.rows[0]!.updated_at.getTime(),
    );
  });

  it('AC-007/AC-017/AC-020: END_TRIP cierra el ciclo y el 409 no publica', async () => {
    const pasajero = await conectar('Pasajero', 0);
    const item = viajeIds[0]!;
    limpiar(pasajero);
    const tokenConductor = await token('Conductor', 1);
    const leerFila = () =>
      db.query<{ updated_at: Date; fila: string }>(
        'SELECT updated_at, row_to_json(v)::text AS fila FROM viaje v WHERE id = $1',
        [item],
      );
    const anterior = await leerFila();
    await new Promise<void>((resolve) => setTimeout(resolve, 20));

    const respuesta = await ejecutar(tokenConductor, 'END_TRIP', { tripId: item });
    expect(respuesta.statusCode, respuesta.body).toBe(200);
    const completado = await esperarEvento(pasajero, 'trip.completed');
    expect(completado.data.status).toBe('COMPLETED');
    expect(completado.data.finishedAt).not.toBeNull();

    const trasFin = await leerFila();
    expect(trasFin.rows[0]!.updated_at.getTime()).toBeGreaterThan(
      anterior.rows[0]!.updated_at.getTime(),
    );

    const eventosAntes = pasajero.eventos.length;
    for (const accion of ['START_TRIP', 'END_TRIP']) {
      const rechazado = await ejecutar(tokenConductor, accion, { tripId: item });
      expect(rechazado.statusCode, rechazado.body).toBe(409);
    }
    await new Promise<void>((resolve) => setTimeout(resolve, 50));
    const sinCambios = await leerFila();
    expect(sinCambios.rows[0]!.fila).toBe(trasFin.rows[0]!.fila);
    expect(pasajero.eventos).toHaveLength(eventosAntes);
  });

  it('AC-009: CANCEL_TRIP_BY_DRIVER aplica baja lógica con cancelado_por = CONDUCTOR', async () => {
    const item = await solicitar();
    const pasajero = await conectar('Pasajero', 0);
    limpiar(pasajero);

    const respuesta = await ejecutar(await token('Conductor', 1), 'CANCEL_TRIP_BY_DRIVER', {
      tripId: item.id,
    });
    expect(respuesta.statusCode, respuesta.body).toBe(200);
    const cancelado = await esperarEvento(pasajero, 'trip.cancelled');
    expect(cancelado.data.cancelledBy).toBe('DRIVER');
    expect(cancelado.reason).toBeUndefined();

    const fila = await db.query<{ estado: string; cancelado_por: string }>(
      'SELECT estado, cancelado_por FROM viaje WHERE id = $1',
      [item.id],
    );
    expect(fila.rows[0]).toMatchObject({ estado: 'CANCELADO', cancelado_por: 'CONDUCTOR' });
  });

  it('AC-010: CANCEL_TRIP_BY_SYSTEM usa SISTEMA y el reason solo vive en el evento', async () => {
    const item = await solicitar();
    const pasajero = await conectar('Pasajero', 0);
    limpiar(pasajero);

    const respuesta = await ejecutar(await token('OperadorFlota', 3), 'CANCEL_TRIP_BY_SYSTEM', {
      tripId: item.id,
      reason: 'Falla del vehículo',
    });
    expect(respuesta.statusCode, respuesta.body).toBe(200);
    const cancelado = await esperarEvento(pasajero, 'trip.cancelled');
    expect(cancelado.data.cancelledBy).toBe('SYSTEM');
    expect(cancelado.reason).toBe('Falla del vehículo');

    const fila = await db.query<{ cancelado_por: string }>(
      'SELECT cancelado_por FROM viaje WHERE id = $1',
      [item.id],
    );
    expect(fila.rows[0]?.cancelado_por).toBe('SISTEMA');
    expect(JSON.stringify(respuesta.json().data)).not.toContain('Falla del vehículo');
  });

  it('AC-016: el JWT revocado cierra el upgrade con 1008', async () => {
    const socket = new WebSocket(url, ['bearer', 'token-invalido']);
    abiertos.push(socket);
    const codigo = await new Promise<number>((resolve) => {
      socket.addEventListener('close', (evento) => resolve(evento.code), { once: true });
      socket.addEventListener('error', () => resolve(0), { once: true });
    });
    expect(codigo).toBe(1008);
  });
});

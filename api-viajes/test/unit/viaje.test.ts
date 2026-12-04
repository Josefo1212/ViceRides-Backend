import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Viaje } from '../../src/bo/Trips/Viaje.js';
import type { Database } from '../../src/database/Database.js';
import type { UserContext } from '../../src/lib/context.js';
import { setEventPublisher, type TripEventInput } from '../../src/lib/events.js';
import { setIdentityPort, type PersonaContext } from '../../src/lib/identity.js';

const USER_ID = '22222222-2222-4222-8222-222222222222';
const TRIP_ID = '44444444-4444-4444-8444-444444444444';
const FECHA = new Date('2026-11-21T12:00:00.000Z');
const FECHA_CANCEL = new Date('2026-11-21T12:01:00.000Z');
const FECHA_CAMBIO = new Date('2026-11-21T12:02:00.000Z');

const contexto: UserContext = {
  usuarioId: USER_ID,
  email: 'ana@example.com',
  perfiles: [1],
  requestId: 'req-1',
};

interface Row {
  [key: string]: unknown;
}
interface FakeResult {
  rows: Row[];
  rowCount: number;
}
type Resolver = (sql: string, params: unknown[]) => FakeResult;

const resultado = (rows: Row[]): FakeResult => ({ rows, rowCount: rows.length });

/** `Database` doble: resuelve cada consulta por una subcadena distintiva del SQL. */
const createFakeDb = (resolve: Resolver) => {
  const calls: { sql: string; params: unknown[] }[] = [];
  const query = async (sql: string, params: unknown[] = []) => {
    calls.push({ sql, params });
    return resolve(sql, params);
  };
  const db = { query, transaction: async (run: (c: unknown) => Promise<unknown>) => run(db) };
  return { db: db as unknown as Database, calls };
};

const filaViaje = (over: Row = {}): Row => ({
  id: TRIP_ID,
  pasajero_usuario_id: USER_ID,
  conductor_id: null,
  origen_zona_id: 3,
  origen_zona: 'Bella Vista',
  destino_zona_id: 7,
  destino_zona: 'Sambil',
  categoria_viaje: 'ESTANDAR',
  moneda: 'USD',
  distancia_km: '8.50',
  tarifa_base: '7.53',
  multiplicador_demanda: '1.10',
  monto_total: '8.28',
  estado: 'SOLICITADO',
  cancelado_por: null,
  calificacion_viaje: null,
  fecha_solicitud: FECHA,
  fecha_asignacion: null,
  fecha_inicio: null,
  fecha_fin: null,
  fecha_cancelacion: null,
  updated_at: FECHA,
  ...over,
});

interface Mapa {
  zonas?: Map<number, Row>;
  activo?: Row[];
  solicitudes?: number;
  insertar?: Row[];
  insertarError?: unknown;
  viajes?: Row[];
  viajesConductor?: Row[];
  viajeParaConductor?: Row[];
  conductorPorPersona?: Row[];
  total?: number;
  totalConductor?: number;
  cancelarFilas?: number;
  iniciarFilas?: number;
  finalizarFilas?: number;
  contextoUsuario?: PersonaContext & { found: boolean };
}

/** Resolver compartido por las cuatro actions; distingue las consultas por SQL. */
const resolver =
  (map: Mapa): Resolver =>
  (sql, params) => {
    if (sql.includes('FROM zona z JOIN ciudad')) {
      const fila = map.zonas?.get(params[0] as number);
      return resultado(fila === undefined ? [] : [fila]);
    }
    if (sql.includes("estado IN ('SOLICITADO', 'EN_CURSO')")) {
      return resultado(map.activo ?? []);
    }
    if (sql.includes('v.conductor_id = $1::uuid') && sql.includes('count(*)::int AS total')) {
      return resultado([{ total: map.totalConductor ?? 0 }]);
    }
    if (sql.includes('count(*)::int AS total')) {
      return resultado([{ total: map.total ?? map.solicitudes ?? 0 }]);
    }
    if (sql.includes('WHERE persona_id = $1::uuid')) {
      return resultado(map.conductorPorPersona ?? []);
    }
    if (sql.includes('v.conductor_id = $1::uuid') && sql.includes('JOIN zona zo')) {
      return resultado(map.viajesConductor ?? map.viajes ?? [filaViaje()]);
    }
    if (sql.includes('INSERT INTO viaje')) {
      if (map.insertarError !== undefined) throw map.insertarError;
      return resultado(map.insertar ?? [{ id: TRIP_ID, fecha_solicitud: FECHA }]);
    }
    if (sql.includes('JOIN vehiculo v')) return resultado([]);
    if (sql.includes('v.conductor_id = $2::uuid') && sql.includes('JOIN zona zo')) {
      return resultado(map.viajeParaConductor ?? []);
    }
    if (sql.includes('JOIN zona zo')) {
      return resultado(map.viajes ?? [filaViaje()]);
    }
    if (sql.includes('fecha_inicio = now()')) {
      if (map.iniciarFilas === 0) return resultado([]);
      return resultado([
        filaViaje({
          conductor_id: params[1],
          estado: 'EN_CURSO',
          fecha_inicio: FECHA_CAMBIO,
          updated_at: FECHA_CAMBIO,
        }),
      ]);
    }
    if (sql.includes('fecha_fin = now()')) {
      if (map.finalizarFilas === 0) return resultado([]);
      return resultado([
        filaViaje({
          conductor_id: params[1],
          estado: 'COMPLETADO',
          fecha_inicio: FECHA_CAMBIO,
          fecha_fin: FECHA_CAMBIO,
          updated_at: FECHA_CAMBIO,
        }),
      ]);
    }
    if (sql.includes('v.estado = ANY($3::estado_viaje_enum[])')) {
      if (map.cancelarFilas === 0) return resultado([]);
      return resultado([
        filaViaje({
          estado: 'CANCELADO',
          cancelado_por: params[1],
          fecha_cancelacion: FECHA_CAMBIO,
          updated_at: FECHA_CAMBIO,
        }),
      ]);
    }
    if (sql.includes('UPDATE viaje')) {
      if (map.cancelarFilas === 0) return resultado([]);
      if (map.viajes !== undefined) {
        map.viajes = [
          filaViaje({
            estado: 'CANCELADO',
            cancelado_por: 'PASAJERO',
            fecha_cancelacion: FECHA_CANCEL,
            updated_at: FECHA_CANCEL,
          }),
        ];
      }
      return resultado([{ id: TRIP_ID }]);
    }
    throw new Error(`SQL no previsto en el doble: ${sql.slice(0, 80)}`);
  };

const zona = (id: number, activo: boolean): Row => ({
  id,
  nombre: `Zona ${id}`,
  ciudad_id: 1,
  ciudad: 'Caracas',
  entidad_federal_id: 1,
  entidad_federal: 'Distrito Capital',
  activo,
  created_at: FECHA,
  updated_at: FECHA,
});

let mapa: Mapa;
let db: Database;
let calls: { sql: string; params: unknown[] }[];
let eventos: TripEventInput[];

beforeEach(() => {
  mapa = {
    zonas: new Map([
      [3, zona(3, true)],
      [7, zona(7, true)],
    ]),
  };
  const doble = createFakeDb(resolver(mapa));
  db = doble.db;
  calls = doble.calls;
  setIdentityPort({
    getUserContext: async () => mapa.contextoUsuario,
    getPersonasContext: async () => [],
  });
  eventos = [];
  setEventPublisher({ emit: (input) => void eventos.push(input) });
});

afterEach(() => {
  setIdentityPort(undefined);
  setEventPublisher(undefined);
});

const nuevaViaje = () => new Viaje(db, contexto);

const sqlDe = (fragmento: string) => calls.filter((llamada) => llamada.sql.includes(fragmento));

describe('Trips.Viaje.solicitarViaje (T-006)', () => {
  const solicitud = {
    origenZonaId: 3,
    destinoZonaId: 7,
    distanciaKm: 8.5,
  };

  it('AC-001: valida zonas, calcula la tarifa antes del insert y devuelve el TripItem', async () => {
    mapa.solicitudes = 3;
    const item = await nuevaViaje().solicitarViaje(solicitud);

    expect(item).toMatchObject({
      id: TRIP_ID,
      passengerUserId: USER_ID,
      driverId: null,
      originZoneId: 3,
      originZone: 'Bella Vista',
      destinationZoneId: 7,
      destinationZone: 'Sambil',
      category: 'STANDARD',
      currency: 'USD',
      distanceKm: 8.5,
      baseFare: 7.53,
      demandMultiplier: 1.1,
      totalAmount: 8.28,
      status: 'REQUESTED',
      cancelledBy: null,
      rating: null,
      createdAt: FECHA.toISOString(),
      updatedAt: FECHA.toISOString(),
    });
    expect(sqlDe('FROM zona z').map((llamada) => llamada.params)).toEqual([[3], [7]]);
    expect(sqlDe("estado IN ('SOLICITADO', 'EN_CURSO')")[0]?.params).toEqual([USER_ID]);
    expect(sqlDe('count(*)::int AS total')).toHaveLength(1);
    expect(sqlDe('count(*)::int AS total')[0]?.params).toEqual([3]);
    expect(sqlDe('INSERT INTO viaje')[0]?.params).toEqual([
      USER_ID,
      3,
      7,
      'ESTANDAR',
      'USD',
      8.5,
      7.53,
      1.1,
      8.28,
      null,
      null,
      null,
      null,
      null,
      null,
    ]);
  });

  it('AC-002: traduce categoría y moneda al enum de la BD', async () => {
    mapa.viajes = [filaViaje({ categoria_viaje: 'EJECUTIVO', moneda: 'USDT' })];
    const item = await nuevaViaje().solicitarViaje({
      ...solicitud,
      categoria: 'EXECUTIVE',
      moneda: 'USDT',
    });
    expect(item.category).toBe('EXECUTIVE');
    expect(sqlDe('INSERT INTO viaje')[0]?.params?.slice(3, 5)).toEqual(['EJECUTIVO', 'USDT']);
  });

  it('AC-004: zona inexistente → 404 y zona inactiva → 409, sin insertar', async () => {
    mapa.zonas?.set(7, zona(7, false));
    await expect(nuevaViaje().solicitarViaje(solicitud)).rejects.toMatchObject({
      code: 'CONFLICT',
      status: 409,
    });
    expect(sqlDe('INSERT INTO viaje')).toHaveLength(0);

    mapa.zonas?.delete(7);
    await expect(nuevaViaje().solicitarViaje(solicitud)).rejects.toMatchObject({
      code: 'NOT_FOUND',
      status: 404,
    });
  });

  it('AC-006: un viaje activo del pasajero → 409 sin insertar', async () => {
    mapa.activo = [{ id: TRIP_ID }];
    await expect(nuevaViaje().solicitarViaje(solicitud)).rejects.toMatchObject({
      code: 'CONFLICT',
      status: 409,
    });
    expect(sqlDe('INSERT INTO viaje')).toHaveLength(0);
  });

  it('FR-006: 23503 → 404 y 23505 → 409 (redes de seguridad de la BD)', async () => {
    mapa.insertarError = { code: '23503' };
    await expect(nuevaViaje().solicitarViaje(solicitud)).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
    mapa.insertarError = { code: '23505' };
    await expect(nuevaViaje().solicitarViaje(solicitud)).rejects.toMatchObject({
      code: 'CONFLICT',
    });
  });
});

describe('Trips.Viaje.listarMisViajes / obtenerViaje (T-007)', () => {
  const filaCancelada = filaViaje({
    id: '55555555-5555-4555-8555-555555555555',
    estado: 'CANCELADO',
    cancelado_por: 'PASAJERO',
    fecha_cancelacion: FECHA,
  });

  it('AC-008: pagina por defecto y filtra siempre por el usuario del JWT', async () => {
    mapa.viajes = [filaViaje(), filaCancelada];
    mapa.total = 2;
    const datos = await nuevaViaje().listarMisViajes();

    expect(datos.page).toBe(1);
    expect(datos.pageSize).toBe(20);
    expect(datos.total).toBe(2);
    expect(datos.items.map((item) => item.status)).toEqual(['REQUESTED', 'CANCELLED']);
    expect(sqlDe('JOIN zona zo')[0]?.params).toEqual([USER_ID, null, 20, 0]);
    expect(sqlDe('count(*)::int AS total')[0]?.params).toEqual([USER_ID, null]);
  });

  it('AC-008: traduce el estado del filtro y calcula el desplazamiento', async () => {
    mapa.viajes = [filaCancelada];
    mapa.total = 7;
    const datos = await nuevaViaje().listarMisViajes({
      estado: 'CANCELLED',
      page: 3,
      pageSize: 5,
    });
    expect(datos.items[0]?.status).toBe('CANCELLED');
    expect(sqlDe('JOIN zona zo')[0]?.params).toEqual([USER_ID, 'CANCELADO', 5, 10]);
    expect(sqlDe('count(*)::int AS total')[0]?.params).toEqual([USER_ID, 'CANCELADO']);
  });

  it('AC-009: ninguna llamada amplía el alcance con un usuario de params', async () => {
    mapa.viajes = [filaViaje()];
    await nuevaViaje().listarMisViajes();
    await nuevaViaje().obtenerViaje({ tripId: TRIP_ID });
    expect(JSON.stringify(calls)).not.toContain('otro-usuario');
    expect(calls.every((llamada) => !llamada.params.includes('otro-usuario'))).toBe(true);
  });

  it('AC-010: GET_TRIP devuelve el TripItem completo con enum y nombres traducidos', async () => {
    mapa.viajes = [filaCancelada];
    const item = await nuevaViaje().obtenerViaje({ tripId: filaCancelada.id as string });
    expect(item).toMatchObject({
      id: filaCancelada.id,
      status: 'CANCELLED',
      cancelledBy: 'PASSENGER',
      originZone: 'Bella Vista',
      destinationZone: 'Sambil',
      cancelledAt: FECHA.toISOString(),
      createdAt: FECHA.toISOString(),
    });
    expect(sqlDe('JOIN zona zo')[0]?.params).toEqual([filaCancelada.id, USER_ID]);
  });

  it('AC-010: un tripId ajeno o inexistente → 404', async () => {
    mapa.viajes = [];
    await expect(nuevaViaje().obtenerViaje({ tripId: TRIP_ID })).rejects.toMatchObject({
      code: 'NOT_FOUND',
      status: 404,
    });
  });
});

describe('Trips.Viaje.cancelarViaje (T-008)', () => {
  it('AC-011: cancela por UPDATE, sin borrar, con motivo y marcas de tiempo', async () => {
    mapa.viajes = [filaViaje()];
    const item = await nuevaViaje().cancelarViaje({ tripId: TRIP_ID });

    expect(item).toMatchObject({
      id: TRIP_ID,
      status: 'CANCELLED',
      cancelledBy: 'PASSENGER',
      cancelledAt: FECHA_CANCEL.toISOString(),
      updatedAt: FECHA_CANCEL.toISOString(),
    });
    expect(sqlDe('UPDATE viaje')[0]?.params).toEqual([TRIP_ID, USER_ID, 'PASAJERO']);
    expect(sqlDe('UPDATE viaje')[0]?.sql).toContain('updated_at = now()');
    expect(calls.some((llamada) => /\bDELETE\b/i.test(llamada.sql))).toBe(false);
  });

  it('AC-009: un viaje ajeno o inexistente → 404 y sin UPDATE', async () => {
    mapa.viajes = [];
    await expect(nuevaViaje().cancelarViaje({ tripId: TRIP_ID })).rejects.toMatchObject({
      code: 'NOT_FOUND',
      status: 404,
    });
    expect(sqlDe('UPDATE viaje')).toHaveLength(0);
  });

  it('AC-012: EN_CURSO, COMPLETADO o CANCELADO → 409 sin UPDATE (013 solo SOLICITADO)', async () => {
    for (const estado of ['EN_CURSO', 'COMPLETADO', 'CANCELADO']) {
      mapa.viajes = [filaViaje({ estado })];
      await expect(nuevaViaje().cancelarViaje({ tripId: TRIP_ID })).rejects.toMatchObject({
        code: 'CONFLICT',
        status: 409,
      });
    }
    expect(sqlDe('UPDATE viaje')).toHaveLength(0);
  });

  it('FR-009: la guarda de concurrencia (0 filas) → 409', async () => {
    mapa.viajes = [filaViaje()];
    mapa.cancelarFilas = 0;
    await expect(nuevaViaje().cancelarViaje({ tripId: TRIP_ID })).rejects.toMatchObject({
      code: 'CONFLICT',
      status: 409,
    });
  });
});

describe('Trips.Viaje.listarViajesConductor (T-008)', () => {
  const CONDUCTOR_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const PERSONA_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  const contextoConductor: PersonaContext & { found: boolean } = {
    found: true,
    personaId: PERSONA_ID,
    userId: 'u-conductor',
    email: 'conductor@example.com',
    fullName: 'Conductor',
    active: true,
    ciudadId: 7,
  };

  it('AC-005: solo lista los viajes de su conductor, con total y paginación', async () => {
    mapa.contextoUsuario = contextoConductor;
    mapa.conductorPorPersona = [{ id: CONDUCTOR_ID }];
    mapa.viajesConductor = [filaViaje({ id: TRIP_ID, conductor_id: CONDUCTOR_ID })];
    mapa.totalConductor = 3;

    const datos = await nuevaViaje().listarViajesConductor({
      estado: 'IN_PROGRESS',
      page: 2,
      pageSize: 10,
    });

    expect(datos.items).toHaveLength(1);
    expect(datos.items[0]?.driverId).toBe(CONDUCTOR_ID);
    expect(datos.page).toBe(2);
    expect(datos.pageSize).toBe(10);
    expect(datos.total).toBe(3);
    expect(sqlDe('WHERE persona_id = $1::uuid')[0]?.params).toEqual([PERSONA_ID]);
    expect(sqlDe('v.conductor_id = $1::uuid')).toHaveLength(2);
    expect(sqlDe('v.conductor_id = $1::uuid').map((c) => c.params)).toEqual([
      [CONDUCTOR_ID, 'EN_CURSO', 10, 10],
      [CONDUCTOR_ID, 'EN_CURSO'],
    ]);
  });

  it('AC-005: el conductorId nunca sale de params, siempre del JWT', async () => {
    mapa.contextoUsuario = contextoConductor;
    mapa.conductorPorPersona = [{ id: CONDUCTOR_ID }];
    await nuevaViaje().listarViajesConductor({ conductorId: 'otro-conductor' } as never);
    expect(JSON.stringify(calls)).not.toContain('otro-conductor');
  });

  it('AC-005: sin contexto de usuario o sin conductor → 404', async () => {
    await expect(nuevaViaje().listarViajesConductor()).rejects.toMatchObject({
      code: 'NOT_FOUND',
      status: 404,
    });

    mapa.contextoUsuario = contextoConductor;
    mapa.conductorPorPersona = [];
    await expect(nuevaViaje().listarViajesConductor()).rejects.toMatchObject({
      code: 'NOT_FOUND',
      status: 404,
    });
    expect(sqlDe('v.conductor_id = $1::uuid')).toHaveLength(0);
  });
});

describe('Trips.Viaje.iniciarViaje / finalizarViaje (T-009)', () => {
  const CONDUCTOR_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const PERSONA_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

  const conConductor = (): void => {
    mapa.contextoUsuario = {
      found: true,
      personaId: PERSONA_ID,
      userId: 'u-conductor',
      email: 'conductor@example.com',
      fullName: 'Conductor',
      active: true,
      ciudadId: 7,
    };
    mapa.conductorPorPersona = [{ id: CONDUCTOR_ID }];
  };

  it('AC-006/AC-013: SOLICITADO → EN_CURSO con marca de tiempo y evento', async () => {
    conConductor();
    mapa.viajeParaConductor = [filaViaje({ conductor_id: CONDUCTOR_ID })];

    const item = await nuevaViaje().iniciarViaje({ tripId: TRIP_ID });

    expect(item).toMatchObject({
      id: TRIP_ID,
      status: 'IN_PROGRESS',
      driverId: CONDUCTOR_ID,
      startedAt: FECHA_CAMBIO.toISOString(),
      updatedAt: FECHA_CAMBIO.toISOString(),
    });
    expect(sqlDe('fecha_inicio = now()')[0]?.params).toEqual([TRIP_ID, CONDUCTOR_ID]);
    expect(eventos).toHaveLength(1);
    expect(eventos[0]).toMatchObject({
      event: 'trip.started',
      tripId: TRIP_ID,
      requestId: 'req-1',
      data: { status: 'IN_PROGRESS' },
    });
  });

  it('AC-007/AC-020: EN_CURSO → COMPLETADO con marca de tiempo y evento', async () => {
    conConductor();
    mapa.viajeParaConductor = [
      filaViaje({ conductor_id: CONDUCTOR_ID, estado: 'EN_CURSO', fecha_inicio: FECHA }),
    ];

    const item = await nuevaViaje().finalizarViaje({ tripId: TRIP_ID });

    expect(item).toMatchObject({
      status: 'COMPLETED',
      finishedAt: FECHA_CAMBIO.toISOString(),
      updatedAt: FECHA_CAMBIO.toISOString(),
    });
    expect(sqlDe('fecha_fin = now()')[0]?.params).toEqual([TRIP_ID, CONDUCTOR_ID]);
    expect(eventos[0]).toMatchObject({ event: 'trip.completed', requestId: 'req-1' });
  });

  it('AC-008: un viaje ajeno → 404 sin UPDATE ni evento', async () => {
    conConductor();
    mapa.viajeParaConductor = [];
    await expect(nuevaViaje().iniciarViaje({ tripId: TRIP_ID })).rejects.toMatchObject({
      code: 'NOT_FOUND',
      status: 404,
    });
    await expect(nuevaViaje().finalizarViaje({ tripId: TRIP_ID })).rejects.toMatchObject({
      code: 'NOT_FOUND',
      status: 404,
    });
    expect(sqlDe('fecha_inicio = now()')).toHaveLength(0);
    expect(sqlDe('fecha_fin = now()')).toHaveLength(0);
    expect(eventos).toHaveLength(0);
  });

  it('AC-008/AC-017: estado incompatible → 409 sin UPDATE ni evento', async () => {
    conConductor();
    mapa.viajeParaConductor = [
      filaViaje({ conductor_id: CONDUCTOR_ID, estado: 'COMPLETADO' }),
      filaViaje({ conductor_id: CONDUCTOR_ID, estado: 'CANCELADO' }),
    ];
    await expect(nuevaViaje().iniciarViaje({ tripId: TRIP_ID })).rejects.toMatchObject({
      code: 'CONFLICT',
      status: 409,
    });
    mapa.viajeParaConductor = [filaViaje({ conductor_id: CONDUCTOR_ID })];
    await expect(nuevaViaje().finalizarViaje({ tripId: TRIP_ID })).rejects.toMatchObject({
      code: 'CONFLICT',
      status: 409,
    });
    expect(sqlDe('fecha_inicio = now()')).toHaveLength(0);
    expect(sqlDe('fecha_fin = now()')).toHaveLength(0);
    expect(eventos).toHaveLength(0);
  });

  it('AC-017: carrera perdida (0 filas) → 409 sin evento', async () => {
    conConductor();
    mapa.viajeParaConductor = [filaViaje({ conductor_id: CONDUCTOR_ID })];
    mapa.iniciarFilas = 0;
    await expect(nuevaViaje().iniciarViaje({ tripId: TRIP_ID })).rejects.toMatchObject({
      code: 'CONFLICT',
      status: 409,
    });
    expect(eventos).toHaveLength(0);
  });
});

describe('Trips.Viaje.cancelarPorConductor / cancelarPorSistema (T-010)', () => {
  const CONDUCTOR_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const PERSONA_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

  const conConductor = (estado = 'SOLICITADO'): void => {
    mapa.contextoUsuario = {
      found: true,
      personaId: PERSONA_ID,
      userId: 'u-conductor',
      email: 'conductor@example.com',
      fullName: 'Conductor',
      active: true,
      ciudadId: 7,
    };
    mapa.conductorPorPersona = [{ id: CONDUCTOR_ID }];
    mapa.viajeParaConductor = [filaViaje({ conductor_id: CONDUCTOR_ID, estado })];
  };

  it('AC-009: el conductor cancela su viaje → CANCELADO/DRIVER, updated_at y evento', async () => {
    conConductor();
    mapa.viajes = [filaViaje({ conductor_id: CONDUCTOR_ID })];

    const item = await nuevaViaje().cancelarPorConductor({ tripId: TRIP_ID });

    expect(item).toMatchObject({
      id: TRIP_ID,
      status: 'CANCELLED',
      cancelledBy: 'DRIVER',
      cancelledAt: FECHA_CAMBIO.toISOString(),
      updatedAt: FECHA_CAMBIO.toISOString(),
    });
    expect(sqlDe('v.estado = ANY($3::estado_viaje_enum[])')[0]?.params).toEqual([
      TRIP_ID,
      'CONDUCTOR',
      ['SOLICITADO', 'EN_CURSO'],
    ]);
    expect(eventos).toHaveLength(1);
    expect(eventos[0]).toMatchObject({
      event: 'trip.cancelled',
      tripId: TRIP_ID,
      requestId: 'req-1',
      data: { status: 'CANCELLED', cancelledBy: 'DRIVER' },
    });
  });

  it('AC-010: el sistema cancela con reason → CANCELADO/SYSTEM, reason solo en el evento', async () => {
    mapa.viajes = [filaViaje({ estado: 'EN_CURSO' })];

    const item = await nuevaViaje().cancelarPorSistema({
      tripId: TRIP_ID,
      reason: 'Fraude detectado',
    });

    expect(item).toMatchObject({ status: 'CANCELLED', cancelledBy: 'SYSTEM' });
    const lectura = sqlDe('$2::uuid IS NULL OR v.pasajero_usuario_id = $2::uuid')[0];
    expect(lectura?.params).toEqual([TRIP_ID, null]);
    const update = sqlDe('v.estado = ANY($3::estado_viaje_enum[])')[0];
    expect(update?.params).toEqual([TRIP_ID, 'SISTEMA', ['SOLICITADO', 'EN_CURSO']]);
    expect(JSON.stringify(update?.params)).not.toContain('Fraude detectado');
    expect(eventos[0]).toMatchObject({
      event: 'trip.cancelled',
      reason: 'Fraude detectado',
      data: { cancelledBy: 'SYSTEM' },
    });
  });

  it('AC-009: viaje ajeno → 404 sin UPDATE ni evento', async () => {
    conConductor();
    mapa.viajeParaConductor = [];
    await expect(nuevaViaje().cancelarPorConductor({ tripId: TRIP_ID })).rejects.toMatchObject({
      code: 'NOT_FOUND',
      status: 404,
    });
    expect(sqlDe('v.estado = ANY($3::estado_viaje_enum[])')).toHaveLength(0);
    expect(eventos).toHaveLength(0);
  });

  it('AC-009/AC-010: estado no cancelable → 409 sin UPDATE ni evento', async () => {
    conConductor('COMPLETADO');
    await expect(nuevaViaje().cancelarPorConductor({ tripId: TRIP_ID })).rejects.toMatchObject({
      code: 'CONFLICT',
      status: 409,
    });

    mapa.viajes = [filaViaje({ estado: 'CANCELADO' })];
    await expect(nuevaViaje().cancelarPorSistema({ tripId: TRIP_ID })).rejects.toMatchObject({
      code: 'CONFLICT',
      status: 409,
    });
    expect(sqlDe('v.estado = ANY($3::estado_viaje_enum[])')).toHaveLength(0);
    expect(eventos).toHaveLength(0);
  });

  it('AC-017: carrera perdida (0 filas) → 409 sin evento', async () => {
    conConductor();
    mapa.cancelarFilas = 0;
    await expect(nuevaViaje().cancelarPorConductor({ tripId: TRIP_ID })).rejects.toMatchObject({
      code: 'CONFLICT',
      status: 409,
    });
    expect(eventos).toHaveLength(0);
  });

  it('AC-010: viaje inexistente para el sistema → 404 sin UPDATE', async () => {
    mapa.viajes = [];
    await expect(nuevaViaje().cancelarPorSistema({ tripId: TRIP_ID })).rejects.toMatchObject({
      code: 'NOT_FOUND',
      status: 404,
    });
    expect(sqlDe('v.estado = ANY($3::estado_viaje_enum[])')).toHaveLength(0);
  });

  it('Art. 2.4: ninguna cancelación ejecuta DELETE', async () => {
    conConductor();
    await nuevaViaje().cancelarPorConductor({ tripId: TRIP_ID });
    expect(calls.some((llamada) => llamada.sql.includes('DELETE'))).toBe(false);
  });
});

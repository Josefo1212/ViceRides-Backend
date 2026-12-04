import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Viaje } from '../../src/bo/Trips/Viaje.js';
import type { Database } from '../../src/database/Database.js';
import { setBoLogger } from '../../src/lib/bo-log.js';
import { setEventPublisher, type TripEventInput } from '../../src/lib/events.js';
import type { UserContext } from '../../src/lib/context.js';
import { setIdentityPort, type IdentityPort, type PersonaContext } from '../../src/lib/identity.js';
import type { Logger } from '../../src/lib/logger.js';

const USER_ID = '22222222-2222-4222-8222-222222222222';
const TRIP_ID = '44444444-4444-4444-8444-444444444444';
const FECHA = new Date('2026-11-21T12:00:00.000Z');
const CONDUCTOR = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const PERSONAS = [
  'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
  'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
];

const contexto: UserContext = {
  usuarioId: USER_ID,
  email: 'ana@example.com',
  perfiles: [1],
  requestId: 'req-dispatch',
};

interface Row {
  [key: string]: unknown;
}
interface Resultado {
  rows: Row[];
  rowCount: number;
}

interface Mapa {
  candidatos?: Row[];
  contextos?: (PersonaContext & { found: boolean })[];
  falloGrpc?: unknown;
  verificacion?: Row[];
  filasAsignadas?: number;
  asignado?: boolean;
}

let mapa: Mapa;
let llamadasSql: { sql: string; params: unknown[] }[];
let llamadasGrpc: string[][];
let eventos: TripEventInput[];
let avisos: unknown[][];
let db: Database;

const resultado = (rows: Row[]): Resultado => ({ rows, rowCount: rows.length });

const filaViaje = (): Row => ({
  id: TRIP_ID,
  pasajero_usuario_id: USER_ID,
  conductor_id: mapa.asignado === true ? CONDUCTOR : null,
  origen_zona_id: 3,
  origen_zona: 'Bella Vista',
  destino_zona_id: 7,
  destino_zona: 'Sambil',
  categoria_viaje: 'ESTANDAR',
  moneda: 'USD',
  distancia_km: '8.50',
  tarifa_base: '7.53',
  multiplicador_demanda: '1.00',
  monto_total: '7.53',
  estado: 'SOLICITADO',
  cancelado_por: null,
  calificacion_viaje: null,
  fecha_solicitud: FECHA,
  fecha_asignacion: mapa.asignado === true ? FECHA : null,
  fecha_inicio: null,
  fecha_fin: null,
  fecha_cancelacion: null,
  updated_at: FECHA,
});

beforeEach(() => {
  mapa = {};
  llamadasSql = [];
  llamadasGrpc = [];
  eventos = [];
  avisos = [];

  db = {
    query: async (sql: string, params: unknown[] = []) => {
      llamadasSql.push({ sql, params });
      if (sql.includes('FROM zona z')) {
        const id = params[0];
        if (id === 7) return resultado([{ id: 7, ciudad_id: 7, activo: true, lat: null, lng: null }]);
        return resultado([{ id: 3, ciudad_id: 7, activo: true, lat: null, lng: null }]);
      }
      if (sql.includes('JOIN vehiculo v')) return resultado(mapa.candidatos ?? []);
      if (sql.includes("estado IN ('SOLICITADO', 'EN_CURSO')")) return resultado([]);
      if (sql.includes('count(*)::int AS total')) return resultado([{ total: 0 }]);
      if (sql.includes('INSERT INTO viaje')) return resultado([{ id: TRIP_ID }]);
      if (sql.includes('conductor_id IS NULL')) {
        const filas = mapa.filasAsignadas ?? 1;
        if (filas > 0) mapa.asignado = true;
        return { rows: [], rowCount: filas };
      }
      if (sql.includes('WHERE id = $1::uuid')) return resultado(mapa.verificacion ?? []);
      if (sql.includes('JOIN zona zo')) return resultado([filaViaje()]);
      throw new Error(`SQL no previsto en el doble: ${sql.slice(0, 80)}`);
    },
  } as unknown as Database;

  const identidad: IdentityPort = {
    getUserContext: async () => undefined,
    getPersonasContext: async (personaIds) => {
      llamadasGrpc.push(personaIds);
      if (mapa.falloGrpc !== undefined) throw mapa.falloGrpc;
      return (mapa.contextos ?? []).filter(
        (persona): persona is PersonaContext & { found: boolean } =>
          persona.found && personaIds.includes(persona.personaId),
      );
    },
  };
  setIdentityPort(identidad);
  setBoLogger({
    warn: (...args: unknown[]) => void avisos.push(args),
    error: () => undefined,
  } as unknown as Logger);
  setEventPublisher({ emit: (input) => void eventos.push(input) }, {
    warn: (...args: unknown[]) => void avisos.push(args),
    error: () => undefined,
  } as unknown as Logger);
});

afterEach(() => {
  setIdentityPort(undefined);
  setEventPublisher(undefined);
  setBoLogger(undefined);
});

const candidato = (personaId: string, calificacion: string): Row => ({
  id: CONDUCTOR,
  persona_id: personaId,
  calificacion_promedio: calificacion,
  created_at: FECHA,
});

const persona = (personaId: string, ciudadId: number): PersonaContext & { found: boolean } => ({
  found: true,
  personaId,
  userId: `usuario-${personaId}`,
  email: 'conductor@example.com',
  fullName: 'Conductor',
  active: true,
  ciudadId,
});

const solicitud = { origenZonaId: 3, destinoZonaId: 7, distanciaKm: 8.5 };

describe('Trips.Viaje.solicitarViaje — auto-dispatch (014)', () => {
  it('AC-001/AC-002: elige el primer candidato de la misma ciudad en el orden de la SQL', async () => {
    mapa.candidatos = [
      candidato(PERSONAS[0]!, '5.00'),
      candidato(PERSONAS[1]!, '4.90'),
      candidato(PERSONAS[2]!, '4.80'),
    ];
    mapa.contextos = [
      persona(PERSONAS[0]!, 99), // otra ciudad: se descarta
      persona(PERSONAS[1]!, 7), // misma ciudad: gana
      persona(PERSONAS[2]!, 7),
    ];
    mapa.verificacion = [{ id: CONDUCTOR, activo: true, disponible: true }];

    const item = await new Viaje(db, contexto).solicitarViaje(solicitud);

    expect(item.driverId).toBe(CONDUCTOR);
    expect(item.assignedAt).not.toBeNull();
    expect(llamadasSql.filter((c) => c.sql.includes('JOIN vehiculo v'))).toHaveLength(1);
    expect(llamadasGrpc).toEqual([[PERSONAS[0], PERSONAS[1], PERSONAS[2]]]);
    expect(llamadasSql.filter((c) => c.sql.includes('conductor_id IS NULL'))).toHaveLength(1);
    expect(llamadasSql.find((c) => c.sql.includes('conductor_id IS NULL'))?.params).toEqual([
      TRIP_ID,
      CONDUCTOR,
    ]);
    expect(eventos.map((e) => e.event)).toEqual(['trip.requested', 'trip.assigned']);
    expect(eventos.every((e) => e.requestId === 'req-dispatch')).toBe(true);
  });

  it('AC-003: la categoría MOTO solo busca vehículos MOTO (enum de BD)', async () => {
    mapa.candidatos = [];
    await new Viaje(db, contexto).solicitarViaje({ ...solicitud, categoria: 'MOTO' });
    expect(llamadasSql.find((c) => c.sql.includes('JOIN vehiculo v'))?.params).toEqual([['MOTO']]);
  });

  it('AC-003: STANDARD/EJECUTIVO buscan CARRO y CAMIONETA', async () => {
    mapa.candidatos = [];
    await new Viaje(db, contexto).solicitarViaje({ ...solicitud, categoria: 'EXECUTIVE' });
    expect(llamadasSql.find((c) => c.sql.includes('JOIN vehiculo v'))?.params).toEqual([
      ['CARRO', 'CAMIONETA'],
    ]);
  });

  it('AC-004: sin candidato → 200 con driverId null, warn con requestId y sin trip.assigned', async () => {
    mapa.candidatos = [];
    const item = await new Viaje(db, contexto).solicitarViaje(solicitud);

    expect(item.status).toBe('REQUESTED');
    expect(item.driverId).toBeNull();
    expect(avisos.some((args) => JSON.stringify(args).includes('req-dispatch'))).toBe(true);
    expect(eventos.map((e) => e.event)).toEqual(['trip.requested']);
    expect(llamadasSql.some((c) => c.sql.includes('conductor_id IS NULL'))).toBe(false);
  });

  it('AC-004: fallo del gRPC → 200 sin revertir el alta ni publicar trip.assigned', async () => {
    mapa.candidatos = [candidato(PERSONAS[0]!, '5.00')];
    mapa.falloGrpc = new Error('auth-service caído');

    const item = await new Viaje(db, contexto).solicitarViaje(solicitud);

    expect(item.driverId).toBeNull();
    expect(llamadasSql.some((c) => c.sql.includes('INSERT INTO viaje'))).toBe(true);
    expect(eventos.map((e) => e.event)).toEqual(['trip.requested']);
  });

  it('AC-004: carrera perdida en la asignación → 200 sin evento trip.assigned', async () => {
    mapa.candidatos = [candidato(PERSONAS[0]!, '5.00')];
    mapa.contextos = [persona(PERSONAS[0]!, 7)];
    mapa.verificacion = [{ id: CONDUCTOR, activo: true, disponible: true }];
    mapa.filasAsignadas = 0;

    const item = await new Viaje(db, contexto).solicitarViaje(solicitud);

    expect(item.driverId).toBeNull();
    expect(eventos.map((e) => e.event)).toEqual(['trip.requested']);
  });

  it('AC-004: ningún candidato de la ciudad → 200 sin asignar', async () => {
    mapa.candidatos = [candidato(PERSONAS[0]!, '5.00')];
    mapa.contextos = [persona(PERSONAS[0]!, 12)];

    const item = await new Viaje(db, contexto).solicitarViaje(solicitud);

    expect(item.driverId).toBeNull();
    expect(llamadasSql.some((c) => c.sql.includes('conductor_id IS NULL'))).toBe(false);
    expect(llamadasGrpc).toHaveLength(1);
  });
});

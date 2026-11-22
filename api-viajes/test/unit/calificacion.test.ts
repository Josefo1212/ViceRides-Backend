import type { PoolClient } from 'pg';
import { beforeEach, describe, expect, it } from 'vitest';
import { Calificacion } from '../../src/bo/Trips/Calificacion.js';
import type { Database } from '../../src/database/Database.js';
import { ErrorNegocio } from '../../src/errors/ErrorNegocio.js';
import type { UserContext } from '../../src/lib/context.js';

const USUARIO = '22222222-2222-4222-8222-222222222222';
const VIAJE = '44444444-4444-4444-8444-444444444444';
const CONDUCTOR = '55555555-5555-4555-8555-555555555555';
const FECHA = new Date('2026-11-21T12:00:00.000Z');
const DESPUES = new Date('2026-11-22T16:30:00.000Z');

const contexto: UserContext = {
  usuarioId: USUARIO,
  email: 'ana@example.com',
  perfiles: [2],
  requestId: 'req-calificacion',
};

interface Row {
  [key: string]: unknown;
}

interface Escenario {
  viaje?: Row;
  conductor?: Row;
  notaActualizada?: Row;
  conductorActualizado?: Row;
  filasNota?: number;
  falloNota?: unknown;
  falloConductorActualizado?: unknown;
}

interface Llamada {
  sql: string;
  params: unknown[];
  enTransaccion: boolean;
}

const viajeFila = (overrides: Partial<Row> = {}): Row => ({
  id: VIAJE,
  conductor_id: CONDUCTOR,
  estado: 'COMPLETADO',
  calificacion_viaje: null,
  ...overrides,
});

const conductorFila = (overrides: Partial<Row> = {}): Row => ({
  id: CONDUCTOR,
  suma_calificaciones: 4,
  total_calificaciones: 1,
  calificacion_promedio: '4.00',
  updated_at: FECHA,
  ...overrides,
});

const notaFila = (overrides: Partial<Row> = {}): Row => ({
  id: VIAJE,
  calificacion_viaje: 5,
  conductor_id: CONDUCTOR,
  updated_at: DESPUES,
  ...overrides,
});

let escenario: Escenario;
let llamadas: Llamada[];
let transacciones: number;
let db: Database;

beforeEach(() => {
  escenario = {
    viaje: viajeFila(),
    conductor: conductorFila(),
    notaActualizada: notaFila(),
    conductorActualizado: conductorFila({
      suma_calificaciones: 9,
      total_calificaciones: 2,
      calificacion_promedio: '4.50',
      updated_at: DESPUES,
    }),
    filasNota: 1,
  };
  llamadas = [];
  transacciones = 0;

  const client = {
    query: async (sql: string, params: unknown[] = []) => {
      llamadas.push({ sql, params, enTransaccion: true });
      if (sql.includes('v.pasajero_usuario_id = $2::uuid')) {
        const fila = escenario.viaje;
        return { rows: fila === undefined ? [] : [fila], rowCount: fila === undefined ? 0 : 1 };
      }
      if (sql.includes('FOR UPDATE')) {
        const fila = escenario.conductor;
        return { rows: fila === undefined ? [] : [fila], rowCount: fila === undefined ? 0 : 1 };
      }
      if (sql.includes('UPDATE viaje')) {
        if (escenario.falloNota !== undefined) throw escenario.falloNota;
        const filas = escenario.filasNota ?? 0;
        const fila = escenario.notaActualizada;
        return { rows: filas === 0 || fila === undefined ? [] : [fila], rowCount: filas };
      }
      if (sql.includes('UPDATE conductor')) {
        if (escenario.falloConductorActualizado !== undefined) {
          throw escenario.falloConductorActualizado;
        }
        const fila = escenario.conductorActualizado;
        return { rows: fila === undefined ? [] : [fila], rowCount: fila === undefined ? 0 : 1 };
      }
      throw new Error(`SQL no previsto en el doble: ${sql.slice(0, 80)}`);
    },
  } as unknown as PoolClient;

  db = {
    query: client.query,
    transaction: async (run: (client: PoolClient) => Promise<unknown>) => {
      transacciones++;
      return await run(client);
    },
  } as unknown as Database;
});

const calificar = (rating = 5, ctx: UserContext = contexto): Promise<unknown> =>
  new Calificacion(db, ctx).calificarViaje({ tripId: VIAJE, rating });

const codigo = (error: unknown): string | undefined =>
  error instanceof ErrorNegocio ? error.code : undefined;

const detalle = (error: unknown): string | undefined =>
  error instanceof ErrorNegocio ? error.message : undefined;

const porSql = (fragmento: string): Llamada | undefined =>
  llamadas.find((llamada) => llamada.sql.includes(fragmento));

describe('Trips.Calificacion.calificarViaje (016)', () => {
  it('AC-014: calificarViaje vive en el prototipo del BO (Art. 4.5)', () => {
    expect(Object.prototype.hasOwnProperty.call(Calificacion.prototype, 'calificarViaje')).toBe(
      true,
    );
  });

  it('AC-001/AC-006: escribe la nota y recalcula la caché en una sola transacción', async () => {
    const item = (await calificar(5)) as {
      tripId: string;
      rating: number;
      driverId: string;
      averageRating: string;
      ratedAt: string;
    };

    expect(item).toEqual({
      tripId: VIAJE,
      rating: 5,
      driverId: CONDUCTOR,
      averageRating: '4.50',
      ratedAt: DESPUES.toISOString(),
    });
    expect(transacciones).toBe(1);
    // Una lectura de propiedad fuera de la transacción y tres pasos dentro.
    expect(llamadas).toHaveLength(4);
    expect(porSql('UPDATE viaje')?.params).toEqual([VIAJE, 5, USUARIO, CONDUCTOR]);
    expect(porSql('FOR UPDATE')?.params).toEqual([CONDUCTOR]);
    expect(porSql('UPDATE conductor')?.params).toEqual([CONDUCTOR, 9, 2, '4.50']);
    expect(llamadas.every((llamada) => !/\bDELETE\b/i.test(llamada.sql))).toBe(true);
  });

  it('AC-003: un viaje ajeno o inexistente responde 404 sin abrir transacción', async () => {
    escenario.viaje = undefined;
    const error = await calificar().catch((fallo: unknown) => fallo);
    expect(codigo(error)).toBe('NOT_FOUND');
    expect(transacciones).toBe(0);
  });

  it('AC-002: un viaje ya calificado responde 409 RATING_ALREADY_EXISTS sin tocar la caché', async () => {
    escenario.viaje = viajeFila({ calificacion_viaje: 5 });
    const error = await calificar(4).catch((fallo: unknown) => fallo);
    expect(codigo(error)).toBe('CONFLICT');
    expect(detalle(error)).toBe('RATING_ALREADY_EXISTS');
    expect(transacciones).toBe(0);
    expect(porSql('UPDATE conductor')).toBeUndefined();
  });

  it('AC-004: un viaje sin conductor o no COMPLETADO responde 409 INVALID_TRIP_STATE', async () => {
    for (const viaje of [viajeFila({ conductor_id: null }), viajeFila({ estado: 'SOLICITADO' })]) {
      llamadas = [];
      escenario.viaje = viaje;
      const error = await calificar().catch((fallo: unknown) => fallo);
      expect(codigo(error)).toBe('CONFLICT');
      expect(detalle(error)).toBe('INVALID_TRIP_STATE');
      expect(porSql('UPDATE conductor')).toBeUndefined();
    }
    expect(transacciones).toBe(0);
  });

  it('AC-011: un conductor inexistente responde 404 y no escribe la nota', async () => {
    escenario.conductor = undefined;
    const error = await calificar().catch((fallo: unknown) => fallo);
    expect(codigo(error)).toBe('NOT_FOUND');
    expect(porSql('UPDATE viaje')).toBeUndefined();
    expect(porSql('UPDATE conductor')).toBeUndefined();
  });

  it('AC-002: la carrera (0 filas en el UPDATE) responde 409 RATING_ALREADY_EXISTS', async () => {
    escenario.filasNota = 0;
    const error = await calificar().catch((fallo: unknown) => fallo);
    expect(codigo(error)).toBe('CONFLICT');
    expect(detalle(error)).toBe('RATING_ALREADY_EXISTS');
    expect(porSql('UPDATE conductor')).toBeUndefined();
  });

  it('AC-007: el promedio se calcula con decimales exactos desde los valores bloqueados', async () => {
    escenario.conductor = conductorFila({ suma_calificaciones: 0, total_calificaciones: 0 });
    escenario.conductorActualizado = conductorFila({
      suma_calificaciones: 1,
      total_calificaciones: 1,
      calificacion_promedio: '1.00',
      updated_at: DESPUES,
    });
    const item = (await calificar(1)) as { averageRating: string };
    expect(item.averageRating).toBe('1.00');
    expect(porSql('UPDATE conductor')?.params).toEqual([CONDUCTOR, 1, 1, '1.00']);
  });

  it('AC-009: ratedAt es la marca de agua del viaje, que sigue COMPLETADO', async () => {
    escenario.notaActualizada = notaFila({ updated_at: DESPUES });
    const item = (await calificar()) as { ratedAt: string };
    expect(item.ratedAt).toBe(DESPUES.toISOString());
    const sql = porSql('UPDATE viaje')?.sql ?? '';
    expect(sql).toContain("estado = 'COMPLETADO'");
    expect(sql).toContain('calificacion_viaje IS NULL');
    expect(sql).toContain('updated_at = now()');
  });

  it('NFR-004: un fallo al actualizar la caché propaga el error para que se revierta la nota', async () => {
    escenario.falloConductorActualizado = new Error('fallo de BD');
    await expect(calificar()).rejects.toThrow('fallo de BD');
    expect(porSql('UPDATE viaje')).toBeDefined();
    expect(porSql('UPDATE conductor')).toBeDefined();
    expect(llamadas).toHaveLength(4);
  });
});

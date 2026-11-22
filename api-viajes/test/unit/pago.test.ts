import type { PoolClient } from 'pg';
import { beforeEach, describe, expect, it } from 'vitest';
import { Pago, type CrearPagoInput } from '../../src/bo/Trips/Pago.js';
import type { Database } from '../../src/database/Database.js';
import { ErrorNegocio } from '../../src/errors/ErrorNegocio.js';
import type { UserContext } from '../../src/lib/context.js';

const USUARIO = '22222222-2222-4222-8222-222222222222';
const VIAJE = '44444444-4444-4444-8444-444444444444';
const PAGO = '55555555-5555-4555-8555-555555555555';
const CLAVE = '550e8400-e29b-41d4-a716-446655440000';
const FECHA = new Date('2026-11-21T12:00:00.000Z');

const contexto: UserContext = {
  usuarioId: USUARIO,
  email: 'ana@example.com',
  perfiles: [1],
  requestId: 'req-pago',
  idempotencyKey: CLAVE,
};

const pagoValido: CrearPagoInput = {
  tripId: VIAJE,
  method: 'TARJETA',
  referencia: 'REF-2026-001',
};

interface Row {
  [key: string]: unknown;
}

interface Escenario {
  viaje?: Row;
  porClave?: (Row | undefined)[];
  insert?: Row;
  falloInsert?: unknown;
}

interface Llamada {
  sql: string;
  params: unknown[];
  enTransaccion: boolean;
}

const viajeFila = (overrides: Partial<Row> = {}): Row => ({
  id: VIAJE,
  pasajero_usuario_id: USUARIO,
  estado: 'COMPLETADO',
  moneda: 'USD',
  monto_total: '7.53',
  ...overrides,
});

const pagoFila = (overrides: Partial<Row> = {}): Row => ({
  id: PAGO,
  viaje_id: VIAJE,
  pasajero_usuario_id: USUARIO,
  metodo_pago: 'TARJETA',
  moneda: 'USD',
  tasa_cambio: null,
  referencia: 'REF-2026-001',
  monto_pagado: '7.53',
  estado_pago: 'PENDIENTE',
  fecha_pago: FECHA,
  created_at: FECHA,
  updated_at: FECHA,
  idempotency_key: CLAVE,
  ...overrides,
});

const pgError = (code: string, constraint?: string): Error =>
  Object.assign(new Error(`error ${code}`), { code, constraint });

let escenario: Escenario;
let llamadas: Llamada[];
let transacciones: number;
let db: Database;

beforeEach(() => {
  escenario = { viaje: viajeFila() };
  llamadas = [];
  transacciones = 0;

  const client = {
    query: async (sql: string, params: unknown[] = []) => {
      llamadas.push({ sql, params, enTransaccion: true });
      if (sql.includes("v.estado = 'COMPLETADO'")) {
        const viaje = escenario.viaje;
        const fila =
          viaje?.estado === 'COMPLETADO'
            ? {
                id: viaje.id,
                monto_total: viaje.monto_total,
                moneda: viaje.moneda,
              }
            : undefined;
        return { rows: fila === undefined ? [] : [fila], rowCount: fila === undefined ? 0 : 1 };
      }
      if (sql.includes('FROM viaje v')) {
        const fila = escenario.viaje;
        return { rows: fila === undefined ? [] : [fila], rowCount: fila === undefined ? 0 : 1 };
      }
      if (sql.includes('p.idempotency_key = $1')) {
        const fila = escenario.porClave?.shift();
        return { rows: fila === undefined ? [] : [fila], rowCount: fila === undefined ? 0 : 1 };
      }
      if (sql.includes('INSERT INTO pago_viaje')) {
        if (escenario.falloInsert !== undefined) throw escenario.falloInsert;
        const fila = escenario.insert ?? pagoFila();
        return { rows: [fila], rowCount: 1 };
      }
      throw new Error(`SQL no previsto en el doble: ${sql.slice(0, 80)}`);
    },
  } as unknown as PoolClient;

  db = {
    transaction: async (run: (client: PoolClient) => Promise<unknown>) => {
      transacciones++;
      return await run(client);
    },
  } as unknown as Database;
});

const crear = (input: CrearPagoInput = pagoValido, ctx: UserContext = contexto): Promise<unknown> =>
  new Pago(db, ctx).crearPago(input);

const codigo = (error: unknown): string | undefined =>
  error instanceof ErrorNegocio ? error.code : undefined;

const detalle = (error: unknown): string | undefined =>
  error instanceof ErrorNegocio ? error.message : undefined;

const insertados = (): Llamada[] =>
  llamadas.filter((c) => c.sql.includes('INSERT INTO pago_viaje'));

describe('Trips.Pago.crearPago (015)', () => {
  it('AC-001/AC-021: copia importe y moneda del viaje, inserta PENDIENTE con la clave y avanza updated_at', async () => {
    const item = (await crear()) as {
      id: string;
      tripId: string;
      method: string;
      currency: string;
      amount: string;
      exchangeRate: string | null;
      reference: string | null;
      status: string;
      paidAt: string;
      createdAt: string;
      updatedAt: string;
    };

    expect(item).toMatchObject({
      id: PAGO,
      tripId: VIAJE,
      method: 'TARJETA',
      currency: 'USD',
      amount: '7.53',
      exchangeRate: null,
      reference: 'REF-2026-001',
      status: 'PENDING',
      paidAt: FECHA.toISOString(),
      updatedAt: FECHA.toISOString(),
    });
    expect(transacciones).toBe(1);
    expect(llamadas.every((c) => c.enTransaccion)).toBe(true);
    expect(insertados()).toHaveLength(1);
    expect(insertados()[0]!.params).toEqual([
      VIAJE,
      'TARJETA',
      'USD',
      null,
      'REF-2026-001',
      '7.53',
      CLAVE,
    ]);
  });

  it('AC-001: VES guarda la tasa como cadena y la devuelve en exchangeRate', async () => {
    escenario.viaje = viajeFila({ moneda: 'VES', monto_total: '100.00' });
    escenario.insert = pagoFila({ moneda: 'VES', tasa_cambio: '36.5000', monto_pagado: '100.00' });

    const item = (await crear({
      tripId: VIAJE,
      method: 'PAGO_MOVIL',
      currency: 'VES',
      tasaCambio: '36.5',
      referencia: 'REF-VES',
    })) as { currency: string; exchangeRate: string | null; amount: string };

    expect(item).toMatchObject({ currency: 'VES', exchangeRate: '36.5000', amount: '100.00' });
    expect(insertados()[0]!.params[3]).toBe('36.5');
  });

  it('AC-002: un viaje ajeno o inexistente responde 404', async () => {
    // El WHERE de ObtenerViajePorId filtra por propietario: 0 filas en el doble.
    escenario.viaje = undefined;
    const error = await crear().catch((caught: unknown) => caught);
    expect(codigo(error)).toBe('NOT_FOUND');
    expect(insertados()).toHaveLength(0);
  });

  it('AC-003: un viaje no COMPLETADO responde 409 INVALID_TRIP_STATE', async () => {
    escenario.viaje = viajeFila({ estado: 'EN_CURSO' });
    const error = await crear().catch((caught: unknown) => caught);
    expect(codigo(error)).toBe('CONFLICT');
    expect(detalle(error)).toBe('INVALID_TRIP_STATE');
    expect(insertados()).toHaveLength(0);
  });

  it('AC-008: una moneda distinta a la del viaje responde 409 INVALID_TRIP_STATE', async () => {
    const error = await crear({ ...pagoValido, currency: 'VES', tasaCambio: '36.5' }).catch(
      (caught: unknown) => caught,
    );
    expect(codigo(error)).toBe('CONFLICT');
    expect(detalle(error)).toBe('INVALID_TRIP_STATE');
  });

  it('AC-008: VES sin tasa se rechaza en la guarda final antes de insertar', async () => {
    escenario.viaje = viajeFila({ moneda: 'VES' });
    const sinTasa = await crear({ ...pagoValido, currency: 'VES' }).catch(
      (caught: unknown) => caught,
    );
    expect(codigo(sinTasa)).toBe('VALIDATION_ERROR');
    expect(detalle(sinTasa)).toBe('TASA_CAMBIO_REQUERIDA');
    expect(insertados()).toHaveLength(0);
  });

  it('AC-004: misma clave y mismo payload devuelve la fila existente sin insertar', async () => {
    escenario.porClave = [pagoFila()];

    const item = (await crear()) as { id: string; status: string };

    expect(item.id).toBe(PAGO);
    expect(item.status).toBe('PENDING');
    expect(insertados()).toHaveLength(0);
  });

  it('AC-004: misma clave con otro payload responde 409 PAYMENT_IDEMPOTENCY_CONFLICT', async () => {
    escenario.porClave = [pagoFila({ metodo_pago: 'ZELLE' })];

    const error = await crear().catch((caught: unknown) => caught);

    expect(codigo(error)).toBe('CONFLICT');
    expect(detalle(error)).toBe('PAYMENT_IDEMPOTENCY_CONFLICT');
    expect(insertados()).toHaveLength(0);
  });

  it('AC-004: la carrera 23505 de uq_pago_idempotency se resuelve releyendo la fila', async () => {
    escenario.porClave = [undefined, pagoFila({ id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' })];
    escenario.falloInsert = pgError('23505', 'uq_pago_idempotency');

    const item = (await crear()) as { id: string };

    expect(item.id).toBe('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
    expect(insertados()).toHaveLength(1);
    expect(llamadas.filter((c) => c.sql.includes('p.idempotency_key = $1'))).toHaveLength(2);
  });

  it('AC-008: 23505 de uq_pago_referencia responde 409 PAYMENT_REFERENCE_CONFLICT', async () => {
    escenario.falloInsert = pgError('23505', 'uq_pago_referencia');

    const error = await crear().catch((caught: unknown) => caught);

    expect(codigo(error)).toBe('CONFLICT');
    expect(detalle(error)).toBe('PAYMENT_REFERENCE_CONFLICT');
  });

  it('AC-013: tras RECHAZADO inserta una fila nueva con la misma clave y conserva el historial', async () => {
    const rechazado = pagoFila({ estado_pago: 'RECHAZADO', updated_at: FECHA });
    escenario.porClave = [rechazado];
    escenario.insert = pagoFila({ id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb' });

    const item = (await crear()) as { id: string; status: string };

    expect(item.id).toBe('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb');
    expect(item.status).toBe('PENDING');
    expect(insertados()).toHaveLength(1);
    expect(insertados()[0]!.params[6]).toBe(CLAVE);
    expect(llamadas.some((c) => /UPDATE|DELETE/.test(c.sql))).toBe(false);
  });

  it('AC-004: sin idempotencyKey en el contexto falla cerrado', async () => {
    const error = await crear(pagoValido, { ...contexto, idempotencyKey: undefined }).catch(
      (caught: unknown) => caught,
    );
    expect(codigo(error)).toBe('BAD_REQUEST');
    expect(detalle(error)).toBe('PAYMENT_IDEMPOTENCY_REQUIRED');
    expect(transacciones).toBe(0);
  });
});

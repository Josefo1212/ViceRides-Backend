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
  porId?: Row;
  listado?: Row[];
  total?: number;
  actualizado?: Row;
  filasActualizadas?: number;
  falloUpdate?: unknown;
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
      if (sql.includes('FROM pago_viaje p') && sql.includes('p.id = $1')) {
        const fila = escenario.porId;
        return { rows: fila === undefined ? [] : [fila], rowCount: fila === undefined ? 0 : 1 };
      }
      if (sql.includes('ORDER BY p.fecha_pago DESC')) {
        const filas = escenario.listado ?? [];
        return { rows: filas, rowCount: filas.length };
      }
      if (sql.includes('count(*)')) {
        const total = escenario.total ?? 0;
        return { rows: [{ total }], rowCount: 1 };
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
      if (sql.includes('UPDATE pago_viaje')) {
        if (escenario.falloUpdate !== undefined) throw escenario.falloUpdate;
        const filas = escenario.filasActualizadas ?? 1;
        const fila = escenario.actualizado ?? pagoFila();
        return { rows: filas === 0 ? [] : [fila], rowCount: filas };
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

const crear = (input: CrearPagoInput = pagoValido, ctx: UserContext = contexto): Promise<unknown> =>
  new Pago(db, ctx).crearPago(input);

const listar = (
  params: Record<string, unknown> = {},
  ctx: UserContext = contexto,
): Promise<unknown> => new Pago(db, ctx).listarMisPagos(params);

const obtener = (paymentId: string, ctx: UserContext = contexto): Promise<unknown> =>
  new Pago(db, ctx).obtenerPago({ paymentId });

const confirmar = (paymentId: string, ctx: UserContext = contexto): Promise<unknown> =>
  new Pago(db, ctx).confirmarPago({ paymentId });

const rechazar = (
  paymentId: string,
  reason?: string,
  ctx: UserContext = contexto,
): Promise<unknown> => new Pago(db, ctx).rechazarPago({ paymentId, reason });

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

describe('Trips.Pago.listarMisPagos / obtenerPago (015)', () => {
  it('AC-014: lista solo propios, pagina y usa el total de la consulta de conteo', async () => {
    escenario.listado = [pagoFila(), pagoFila({ id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc' })];
    escenario.total = 7;

    const page = (await listar({ page: 2, pageSize: 3 })) as {
      items: { id: string }[];
      page: number;
      pageSize: number;
      total: number;
    };

    expect(page).toMatchObject({ page: 2, pageSize: 3, total: 7 });
    expect(page.items.map((item) => item.id)).toEqual([
      PAGO,
      'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
    ]);
    const listado = llamadas.find((c) => c.sql.includes('ORDER BY p.fecha_pago DESC'))!;
    expect(listado.params).toEqual([USUARIO, 3, 3]);
    const conteo = llamadas.find((c) => c.sql.includes('count(*)'))!;
    expect(conteo.params).toEqual([USUARIO]);
  });

  it('AC-014: aplica page=1 y pageSize=20 por omisión', async () => {
    escenario.listado = [];
    escenario.total = 0;

    const page = (await listar()) as { page: number; pageSize: number; total: number };

    expect(page).toMatchObject({ page: 1, pageSize: 20, total: 0 });
    expect(llamadas.find((c) => c.sql.includes('ORDER BY p.fecha_pago DESC'))!.params).toEqual([
      USUARIO,
      20,
      0,
    ]);
  });

  it('AC-015: el detalle propio se mapea a PaymentItem y filtra por el JWT', async () => {
    escenario.porId = pagoFila();

    const item = (await obtener(PAGO)) as { id: string; tripId: string; status: string };

    expect(item).toMatchObject({ id: PAGO, tripId: VIAJE, status: 'PENDING' });
    expect(llamadas.find((c) => c.sql.includes('p.id = $1'))!.params).toEqual([PAGO, USUARIO]);
  });

  it('AC-015: un pago ajeno o inexistente responde 404 sin revelar existencia', async () => {
    const error = await obtener(PAGO).catch((caught: unknown) => caught);
    expect(codigo(error)).toBe('NOT_FOUND');
  });
});

describe('Trips.Pago.confirmarPago / rechazarPago (015)', () => {
  const APROBADO = new Date('2026-11-22T09:00:00.000Z');

  beforeEach(() => {
    escenario.porId = pagoFila();
  });

  const update = (): Llamada => llamadas.find((c) => c.sql.includes('UPDATE pago_viaje'))!;

  it('AC-009: confirma con guarda atómica, avanza updated_at y lee con alcance operativo', async () => {
    escenario.actualizado = pagoFila({ estado_pago: 'APROBADO', updated_at: APROBADO });

    const item = (await confirmar(PAGO)) as { status: string; updatedAt: string };

    expect(item).toMatchObject({ status: 'APPROVED', updatedAt: APROBADO.toISOString() });
    expect(transacciones).toBe(1);
    expect(update().params).toEqual([PAGO, 'APROBADO']);
    expect(llamadas.find((c) => c.sql.includes('p.id = $1'))!.params).toEqual([PAGO, null]);
  });

  it('AC-010: un pago ya terminal no puede confirmarse ni rechazarse', async () => {
    for (const estado of ['APROBADO', 'RECHAZADO']) {
      llamadas = [];
      escenario.porId = pagoFila({ estado_pago: estado });

      const error = await confirmar(PAGO).catch((caught: unknown) => caught);

      expect(codigo(error), estado).toBe('CONFLICT');
      expect(detalle(error), estado).toBe('PAYMENT_STATE_CONFLICT');
      expect(
        llamadas.some((c) => c.sql.includes('UPDATE pago_viaje')),
        estado,
      ).toBe(false);
    }
  });

  it('AC-010: 0 filas en la guarda de estado responde 409 PAYMENT_STATE_CONFLICT', async () => {
    escenario.filasActualizadas = 0;

    const error = await confirmar(PAGO).catch((caught: unknown) => caught);

    expect(codigo(error)).toBe('CONFLICT');
    expect(detalle(error)).toBe('PAYMENT_STATE_CONFLICT');
  });

  it('AC-012: un segundo pago aprobado del viaje responde 409 PAYMENT_ALREADY_APPROVED', async () => {
    escenario.falloUpdate = pgError('23505', 'uq_pago_viaje_aprobado');

    const error = await confirmar(PAGO).catch((caught: unknown) => caught);

    expect(codigo(error)).toBe('CONFLICT');
    expect(detalle(error)).toBe('PAYMENT_ALREADY_APPROVED');
  });

  it('AC-011: rechaza conservando la fila, avanza updated_at y ecoa reason sin persistirlo', async () => {
    escenario.actualizado = pagoFila({ estado_pago: 'RECHAZADO', updated_at: APROBADO });

    const item = (await rechazar(PAGO, 'Datos incorrectos')) as {
      status: string;
      reason: string | null;
      updatedAt: string;
    };

    expect(item).toMatchObject({
      status: 'REJECTED',
      reason: 'Datos incorrectos',
      updatedAt: APROBADO.toISOString(),
    });
    expect(update().params).toEqual([PAGO, 'RECHAZADO']);
    expect(JSON.stringify(update().params)).not.toContain('Datos incorrectos');
    expect(llamadas.some((c) => /DELETE/.test(c.sql))).toBe(false);
  });

  it('AC-011: sin reason, la respuesta devuelve null', async () => {
    escenario.actualizado = pagoFila({ estado_pago: 'RECHAZADO' });

    const item = (await rechazar(PAGO)) as { status: string; reason: string | null };

    expect(item).toMatchObject({ status: 'REJECTED', reason: null });
  });

  it('AC-011: no existe el pago (o la lectura falla) responde 404 antes de actualizar', async () => {
    escenario.porId = undefined;

    const error = await rechazar(PAGO, 'Motivo').catch((caught: unknown) => caught);

    expect(codigo(error)).toBe('NOT_FOUND');
    expect(llamadas.some((c) => c.sql.includes('UPDATE pago_viaje'))).toBe(false);
  });
});

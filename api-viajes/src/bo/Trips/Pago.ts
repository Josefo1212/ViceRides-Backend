import { fileURLToPath } from 'node:url';
import type { QueryResult, QueryResultRow } from 'pg';
import type { Database } from '../../database/Database.js';
import { ErrorNegocio } from '../../errors/ErrorNegocio.js';
import type { UserContext } from '../../lib/context.js';
import { ESTADO_PAGO_DW, puedeTransitar, type EstadoPago } from './estados-pago.js';
import { bind, loadQueryCatalog, requireQuery, type QueryCatalog } from './loader.js';

/**
 * BO reflejable del subsistema Trips para `pago_viaje` (spec 015).
 *
 * Constructor `(db, userContext)` y métodos en el prototipo (Art. 4.5). El
 * pasajero sale siempre del JWT; la `Idempotency-Key` del `UserContext` la fija
 * el middleware HTTP. Toda escritura ocurre en una transacción y jamás se
 * emite `DELETE` (Art. 2.4).
 */

const QUERIES: QueryCatalog = loadQueryCatalog(
  fileURLToPath(new URL('./queries.yaml', import.meta.url)),
);

const require = (name: string) => requireQuery(QUERIES, name);

interface Consultador {
  query<T extends QueryResultRow = QueryResultRow>(
    text: string,
    params?: unknown[],
  ): Promise<QueryResult<T>>;
}

type PaymentMethod = 'PAGO_MOVIL' | 'ZELLE' | 'EFECTIVO' | 'TARJETA' | 'BINANCE_PAY';
type PaymentCurrency = 'USD' | 'VES' | 'USDT';
type PaymentStatus = 'PENDING' | 'APPROVED' | 'REJECTED';

/** Entrada de `CREATE_PAYMENT`; el importe nunca viene del cliente. */
export interface CrearPagoInput {
  readonly tripId: string;
  readonly method: PaymentMethod;
  readonly currency?: PaymentCurrency;
  readonly tasaCambio?: string;
  readonly referencia?: string;
}

/** Entrada de `LIST_MY_PAYMENTS`; Zod ya aplica los defaults en la frontera. */
export type ListarPagosInput = {
  readonly page?: number;
  readonly pageSize?: number;
};

/** Entrada de `GET_PAYMENT`, `CONFIRM_PAYMENT` y `REJECT_PAYMENT`. */
export type ObtenerPagoInput = {
  readonly paymentId: string;
};

/** Entrada de `REJECT_PAYMENT`; `reason` no se persiste. */
export type RechazarPagoInput = ObtenerPagoInput & {
  readonly reason?: string;
};

/** Respuesta paginada de `LIST_MY_PAYMENTS`. */
export type PagoPage = {
  readonly items: PaymentItem[];
  readonly page: number;
  readonly pageSize: number;
  readonly total: number;
};

/** Pago en la forma del contrato HTTP, en inglés `camelCase` (Art. 4.4). */
export interface PaymentItem {
  readonly id: string;
  readonly tripId: string;
  readonly method: PaymentMethod;
  readonly currency: PaymentCurrency;
  /** `NUMERIC` como cadena decimal exacta (NFR-001). */
  readonly amount: string;
  readonly exchangeRate: string | null;
  readonly reference: string | null;
  readonly status: PaymentStatus;
  /** Solo se ecoa en la respuesta de `REJECT_PAYMENT`: no existe columna. */
  readonly reason: string | null;
  readonly paidAt: string;
  readonly createdAt: string;
  /** Marca de agua del ETL (Art. 8.1). */
  readonly updatedAt: string;
}

interface ViajePagoRow extends QueryResultRow {
  id: string;
  monto_total: string;
  moneda: PaymentCurrency;
}

interface PagoRow extends QueryResultRow {
  id: string;
  viaje_id: string;
  pasajero_usuario_id: string;
  metodo_pago: PaymentMethod;
  moneda: PaymentCurrency;
  tasa_cambio: string | null;
  referencia: string | null;
  monto_pagado: string;
  estado_pago: EstadoPago;
  fecha_pago: Date | string;
  created_at: Date | string;
  updated_at: Date | string;
}

type DatosPago = {
  readonly viajeId: string;
  readonly metodo: PaymentMethod;
  readonly moneda: PaymentCurrency;
  readonly tasaCambio: string | null;
  readonly referencia: string | null;
  readonly montoPagado: string;
  readonly idempotencyKey: string;
};

const iso = (valor: Date | string): string => new Date(valor).toISOString();

const aPago = (fila: PagoRow): PaymentItem => ({
  id: fila.id,
  tripId: fila.viaje_id,
  method: fila.metodo_pago,
  currency: fila.moneda,
  amount: fila.monto_pagado,
  exchangeRate: fila.tasa_cambio,
  reference: fila.referencia,
  status: ESTADO_PAGO_DW[fila.estado_pago] as PaymentStatus,
  reason: null,
  paidAt: iso(fila.fecha_pago),
  createdAt: iso(fila.created_at),
  updatedAt: iso(fila.updated_at),
});

const codigoDe = (error: unknown): string | undefined =>
  typeof error === 'object' && error !== null && 'code' in error
    ? String((error as { code?: unknown }).code ?? '')
    : undefined;

const restriccionDe = (error: unknown): string | undefined =>
  typeof error === 'object' && error !== null && 'constraint' in error
    ? String((error as { constraint?: unknown }).constraint ?? '')
    : undefined;

/** Compara decimales de `NUMERIC` sin convertirlos a `number` (NFR-001). */
const normalizarDecimal = (valor: string | null): string | null => {
  if (valor === null) return null;
  const [entero, decimal = ''] = valor.split('.');
  const recortado = decimal.replace(/0+$/, '');
  return recortado.length === 0 ? entero! : `${entero}.${recortado}`;
};

export class Pago {
  private readonly db: Database;
  private readonly usuarioId: string;
  private readonly idempotencyKey: string | undefined;

  constructor(db: Database, userContext: UserContext) {
    this.db = db;
    this.usuarioId = userContext.usuarioId;
    this.idempotencyKey = userContext.idempotencyKey;
  }

  /** `CREATE_PAYMENT`: alta en `PENDIENTE`, idempotente por clave. */
  async crearPago(input: CrearPagoInput): Promise<PaymentItem> {
    if (this.idempotencyKey === undefined) {
      throw ErrorNegocio.badRequest('PAYMENT_IDEMPOTENCY_REQUIRED');
    }
    const idempotencyKey = this.idempotencyKey;

    return await this.db.transaction(async (client) => {
      await this.leerViaje(client, input.tripId);
      const pagable = await this.viajePagable(client, input.tripId);
      const moneda = input.currency ?? pagable.moneda;
      if (input.currency !== undefined && input.currency !== pagable.moneda) {
        throw ErrorNegocio.conflict('INVALID_TRIP_STATE');
      }

      const datos: DatosPago = {
        viajeId: input.tripId,
        metodo: input.method,
        moneda,
        tasaCambio: this.resolverTasa(moneda, input.tasaCambio),
        referencia: this.resolverReferencia(input.method, input.referencia),
        montoPagado: pagable.monto_total,
        idempotencyKey,
      };

      const existente = await this.resolverPorClave(client, datos, idempotencyKey);
      if (existente !== undefined) return existente;

      try {
        return await this.insertar(client, datos);
      } catch (error) {
        if (codigoDe(error) !== '23505') throw error;
        const restriccion = restriccionDe(error);
        if (restriccion === 'uq_pago_referencia') {
          throw ErrorNegocio.conflict('PAYMENT_REFERENCE_CONFLICT');
        }
        if (restriccion === 'uq_pago_idempotency') {
          const releyido = await this.resolverPorClave(client, datos, idempotencyKey);
          if (releyido !== undefined) return releyido;
        }
        throw error;
      }
    });
  }

  /** `LIST_MY_PAYMENTS`: solo los pagos del `sub` del JWT, paginados. */
  async listarMisPagos(params: ListarPagosInput = {}): Promise<PagoPage> {
    const page = params.page ?? 1;
    const pageSize = params.pageSize ?? 20;
    const listado = require('ListarPagosPasajero');
    const conteo = require('ContarPagosPasajero');

    const [filas, total] = await Promise.all([
      this.db.query<PagoRow>(
        listado.sql,
        bind(listado, {
          pasajeroUsuarioId: this.usuarioId,
          limite: pageSize,
          desplazamiento: (page - 1) * pageSize,
        }),
      ),
      this.db.query<{ total: number }>(
        conteo.sql,
        bind(conteo, { pasajeroUsuarioId: this.usuarioId }),
      ),
    ]);

    return {
      items: filas.rows.map(aPago),
      page,
      pageSize,
      total: Number(total.rows[0]?.total ?? 0),
    };
  }

  /** `GET_PAYMENT`: detalle propio o `404` (sin revelar existencia ajena). */
  async obtenerPago(params: ObtenerPagoInput): Promise<PaymentItem> {
    return aPago(await this.leerFilaCon(this.db, params.paymentId, this.usuarioId));
  }

  /** `CONFIRM_PAYMENT`: `PENDIENTE → APROBADO` con guarda atómica. */
  async confirmarPago(params: ObtenerPagoInput): Promise<PaymentItem> {
    return await this.transicionar(params.paymentId, 'APROBADO');
  }

  /** `REJECT_PAYMENT`: `PENDIENTE → RECHAZADO`; `reason` solo se devuelve. */
  async rechazarPago(params: RechazarPagoInput): Promise<PaymentItem> {
    const item = await this.transicionar(params.paymentId, 'RECHAZADO');
    return { ...item, reason: params.reason ?? null };
  }

  /**
   * Lectura por id con propietario opcional. `null` habilita el alcance
   * operativo de `014` (acciones de Superusuario/Operador/Soporte).
   */
  private async leerFilaCon(
    consultador: Consultador,
    paymentId: string,
    pasajeroUsuarioId: string | null,
  ): Promise<PagoRow> {
    const consulta = require('ObtenerPagoPorId');
    const resultado = await consultador.query<PagoRow>(
      consulta.sql,
      bind(consulta, { paymentId, pasajeroUsuarioId }),
    );
    const fila = resultado.rows[0];
    if (fila === undefined) throw ErrorNegocio.notFound('Pago no encontrado');
    return fila;
  }

  /**
   * Cierre de un pago en una sola transacción. La lectura previa usa la
   * máquina de estados para dar un `409` claro; la guarda definitiva es el
   * `UPDATE … WHERE estado_pago='PENDIENTE'` (0 filas → carrera → `409`).
   */
  private async transicionar(
    paymentId: string,
    estado: 'APROBADO' | 'RECHAZADO',
  ): Promise<PaymentItem> {
    return await this.db.transaction(async (client) => {
      const actual = await this.leerFilaCon(client, paymentId, null);
      if (!puedeTransitar(actual.estado_pago, estado)) {
        throw ErrorNegocio.conflict('PAYMENT_STATE_CONFLICT');
      }

      const consulta = require('ActualizarPagoEstado');
      try {
        const resultado = await client.query<PagoRow>(
          consulta.sql,
          bind(consulta, { paymentId, estado }),
        );
        const fila = resultado.rows[0];
        if (fila === undefined) throw ErrorNegocio.conflict('PAYMENT_STATE_CONFLICT');
        return aPago(fila);
      } catch (error) {
        if (codigoDe(error) === '23505' && restriccionDe(error) === 'uq_pago_viaje_aprobado') {
          throw ErrorNegocio.conflict('PAYMENT_ALREADY_APPROVED');
        }
        throw error;
      }
    });
  }

  /** Propiedad del viaje: la SQL filtra por el `sub` del JWT → 404 si ajeno. */
  private async leerViaje(client: Consultador, viajeId: string): Promise<ViajePagoRow> {
    const consulta = require('ObtenerViajePorId');
    const resultado = await client.query<ViajePagoRow>(
      consulta.sql,
      bind(consulta, { viajeId, pasajeroUsuarioId: this.usuarioId }),
    );
    const fila = resultado.rows[0];
    if (fila === undefined) throw ErrorNegocio.notFound('Viaje no encontrado');
    return fila;
  }

  /** Solo viajes `COMPLETADO`; el importe y la moneda se copian de aquí. */
  private async viajePagable(client: Consultador, viajeId: string): Promise<ViajePagoRow> {
    const consulta = require('ObtenerViajeParaPago');
    const resultado = await client.query<ViajePagoRow>(
      consulta.sql,
      bind(consulta, { viajeId, pasajeroUsuarioId: this.usuarioId }),
    );
    const fila = resultado.rows[0];
    if (fila === undefined) throw ErrorNegocio.conflict('INVALID_TRIP_STATE');
    return fila;
  }

  /** El formato decimal ya lo validó Zod en la frontera (contrato §1). */
  private resolverTasa(moneda: PaymentCurrency, tasaCambio?: string): string | null {
    if (moneda !== 'VES') return null;
    if (tasaCambio === undefined) {
      throw ErrorNegocio.validation('TASA_CAMBIO_REQUERIDA');
    }
    return tasaCambio;
  }

  private resolverReferencia(method: PaymentMethod, referencia?: string): string | null {
    if (method === 'EFECTIVO') return referencia ?? null;
    if (referencia === undefined || referencia.length === 0) {
      throw ErrorNegocio.validation('REFERENCIA_REQUERIDA');
    }
    return referencia;
  }

  /**
   * Un `RECHAZADO` libera la clave (`004`): se inserta una fila nueva y el
   * histórico queda intacto. Cualquier otro estado con la misma clave se
   * devuelve si el payload coincide, o conflictúa si difiere.
   */
  private async resolverPorClave(
    client: Consultador,
    datos: DatosPago,
    clave: string,
  ): Promise<PaymentItem | undefined> {
    const consulta = require('ObtenerPagoPorIdempotencia');
    const resultado = await client.query<PagoRow>(
      consulta.sql,
      bind(consulta, { idempotencyKey: clave }),
    );
    const fila = resultado.rows[0];
    if (fila === undefined || fila.estado_pago === 'RECHAZADO') return undefined;

    const coincide =
      fila.pasajero_usuario_id === this.usuarioId &&
      fila.viaje_id === datos.viajeId &&
      fila.metodo_pago === datos.metodo &&
      fila.moneda === datos.moneda &&
      normalizarDecimal(fila.tasa_cambio) === normalizarDecimal(datos.tasaCambio) &&
      (fila.referencia ?? null) === datos.referencia &&
      normalizarDecimal(fila.monto_pagado) === normalizarDecimal(datos.montoPagado);
    if (!coincide) throw ErrorNegocio.conflict('PAYMENT_IDEMPOTENCY_CONFLICT');
    return aPago(fila);
  }

  private async insertar(client: Consultador, datos: DatosPago): Promise<PaymentItem> {
    const consulta = require('InsertarPago');
    const resultado = await client.query<PagoRow>(consulta.sql, bind(consulta, datos));
    const fila = resultado.rows[0];
    if (fila === undefined) throw new Error('InsertarPago no devolvió fila');
    return aPago(fila);
  }
}

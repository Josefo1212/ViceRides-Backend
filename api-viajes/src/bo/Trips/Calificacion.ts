import { fileURLToPath } from 'node:url';
import type { QueryResultRow } from 'pg';
import type { Database } from '../../database/Database.js';
import { ErrorNegocio } from '../../errors/ErrorNegocio.js';
import type { UserContext } from '../../lib/context.js';
import { bind, loadQueryCatalog, requireQuery, type QueryCatalog } from './loader.js';

/**
 * BO reflejable del subsistema Trips para las calificaciones (spec 016).
 *
 * Constructor `(db, userContext)` y métodos en el prototipo (Art. 4.5). La nota
 * es terminal y se guarda en `viaje.calificacion_viaje`; la caché del conductor
 * se recalcula en la **misma transacción** (sin triggers, ADR-0001). El
 * pasajero sale siempre del JWT: ningún parámetro puede suplantarlo.
 */

const QUERIES: QueryCatalog = loadQueryCatalog(
  fileURLToPath(new URL('./queries.yaml', import.meta.url)),
);

const require = (name: string) => requireQuery(QUERIES, name);

/** Entrada de `RATE_TRIP`; Zod ya garantiza el entero `1..5` en la frontera. */
export interface CalificarViajeInput {
  readonly tripId: string;
  readonly rating: number;
}

/** Entrada de `LIST_MY_RATINGS`; Zod ya aplica los defaults en la frontera. */
export type ListarCalificacionesInput = {
  readonly page?: number;
  readonly pageSize?: number;
};

/** Entrada de `GET_DRIVER_RATING`. */
export type ObtenerConductorInput = {
  readonly driverId: string;
};

/** Nota en la forma del contrato HTTP, en inglés `camelCase` (Art. 4.4). */
export interface RatingItem {
  readonly tripId: string;
  readonly rating: number;
  readonly driverId: string;
  /** `NUMERIC(3,2)` como cadena decimal exacta (NFR-001). */
  readonly averageRating: string;
  /** Marca de agua del viaje para el ETL (Art. 8.1). */
  readonly ratedAt: string;
}

/** Item del listado propio: la nota y el mínimo para identificar el viaje. */
export interface RatingListItem extends RatingItem {
  readonly originZone: string;
  readonly destinationZone: string;
  readonly requestedAt: string;
  readonly completedAt: string | null;
}

/** Respuesta paginada de `LIST_MY_RATINGS`. */
export type RatingPage = {
  readonly items: RatingListItem[];
  readonly page: number;
  readonly pageSize: number;
  readonly total: number;
};

/** Caché agregada expuesta por `GET_DRIVER_RATING`. */
export interface DriverRatingItem {
  readonly driverId: string;
  readonly sum: number;
  readonly total: number;
  readonly averageRating: string;
}

interface ViajeCalificacionRow extends QueryResultRow {
  id: string;
  conductor_id: string | null;
  estado: string;
  calificacion_viaje: number | null;
}

interface ConductorRow extends QueryResultRow {
  id: string;
  suma_calificaciones: number | string;
  total_calificaciones: number | string;
  calificacion_promedio: string;
  updated_at: Date | string;
}

interface NotaRow extends QueryResultRow {
  id: string;
  calificacion_viaje: number | null;
  conductor_id: string | null;
  updated_at: Date | string;
}

interface ListadoRow extends QueryResultRow {
  id: string;
  calificacion_viaje: number;
  conductor_id: string;
  calificacion_promedio: string;
  updated_at: Date | string;
  origen_zona: string;
  destino_zona: string;
  fecha_solicitud: Date | string;
  fecha_fin: Date | string | null;
}

const iso = (valor: Date | string): string => new Date(valor).toISOString();

const aItemListado = (fila: ListadoRow): RatingListItem => ({
  tripId: fila.id,
  rating: fila.calificacion_viaje,
  driverId: fila.conductor_id,
  averageRating: fila.calificacion_promedio,
  ratedAt: iso(fila.updated_at),
  originZone: fila.origen_zona,
  destinationZone: fila.destino_zona,
  requestedAt: iso(fila.fecha_solicitud),
  completedAt: fila.fecha_fin === null ? null : iso(fila.fecha_fin),
});

export class Calificacion {
  private readonly db: Database;
  private readonly usuarioId: string;

  constructor(db: Database, userContext: UserContext) {
    this.db = db;
    this.usuarioId = userContext.usuarioId;
  }

  /** `RATE_TRIP`: nota terminal del viaje propio y recálculo atómico de la caché. */
  async calificarViaje(input: CalificarViajeInput): Promise<RatingItem> {
    const lectura = require('ObtenerViajeParaCalificacion');
    const viaje = (
      await this.db.query<ViajeCalificacionRow>(
        lectura.sql,
        bind(lectura, { viajeId: input.tripId, pasajeroUsuarioId: this.usuarioId }),
      )
    ).rows[0];

    if (viaje === undefined) throw ErrorNegocio.notFound('Viaje no encontrado');
    if (viaje.calificacion_viaje !== null) {
      throw ErrorNegocio.conflict('RATING_ALREADY_EXISTS');
    }
    if (viaje.conductor_id === null || viaje.estado !== 'COMPLETADO') {
      throw ErrorNegocio.conflict('INVALID_TRIP_STATE');
    }
    const conductorId = viaje.conductor_id;

    return await this.db.transaction(async (client) => {
      const bloqueo = require('BloquearConductor');
      const conductor = (
        await client.query<ConductorRow>(bloqueo.sql, bind(bloqueo, { conductorId }))
      ).rows[0];
      if (conductor === undefined) throw ErrorNegocio.notFound('Conductor no encontrado');

      const escrituraNota = require('ActualizarCalificacionViaje');
      const nota = (
        await client.query<NotaRow>(
          escrituraNota.sql,
          bind(escrituraNota, {
            viajeId: input.tripId,
            nota: input.rating,
            pasajeroUsuarioId: this.usuarioId,
            conductorId,
          }),
        )
      ).rows[0];
      if (nota === undefined) throw ErrorNegocio.conflict('RATING_ALREADY_EXISTS');

      const suma = Number(conductor.suma_calificaciones) + input.rating;
      const total = Number(conductor.total_calificaciones) + 1;
      const promedio = (suma / total).toFixed(2);

      const escrituraConductor = require('ActualizarConductorCalificacion');
      const actualizado = (
        await client.query<ConductorRow>(
          escrituraConductor.sql,
          bind(escrituraConductor, {
            conductorId,
            suma,
            total,
            promedio,
          }),
        )
      ).rows[0];
      if (actualizado === undefined) throw ErrorNegocio.notFound('Conductor no encontrado');

      return {
        tripId: nota.id,
        rating: nota.calificacion_viaje ?? input.rating,
        driverId: conductorId,
        averageRating: actualizado.calificacion_promedio,
        ratedAt: iso(nota.updated_at),
      };
    });
  }

  /** `LIST_MY_RATINGS`: solo las notas del `sub` del JWT, paginadas. */
  async listarMisCalificaciones(params: ListarCalificacionesInput = {}): Promise<RatingPage> {
    const page = params.page ?? 1;
    const pageSize = params.pageSize ?? 20;
    const listado = require('ListarCalificacionesPasajero');
    const conteo = require('ContarCalificacionesPasajero');

    const [filas, total] = await Promise.all([
      this.db.query<ListadoRow>(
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
      items: filas.rows.map(aItemListado),
      page,
      pageSize,
      total: Number(total.rows[0]?.total ?? 0),
    };
  }

  /** `GET_DRIVER_RATING`: lectura operativa de la caché, sin exponer viajes. */
  async obtenerCalificacionConductor(params: ObtenerConductorInput): Promise<DriverRatingItem> {
    const consulta = require('ObtenerConductorPorId');
    const conductor = (
      await this.db.query<ConductorRow>(
        consulta.sql,
        bind(consulta, { conductorId: params.driverId }),
      )
    ).rows[0];

    if (conductor === undefined) throw ErrorNegocio.notFound('Conductor no encontrado');
    return {
      driverId: conductor.id,
      sum: Number(conductor.suma_calificaciones),
      total: Number(conductor.total_calificaciones),
      averageRating: conductor.calificacion_promedio,
    };
  }
}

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

const iso = (valor: Date | string): string => new Date(valor).toISOString();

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
}

import { fileURLToPath } from 'node:url';
import type { QueryResult, QueryResultRow } from 'pg';
import type { Database } from '../../database/Database.js';
import { ErrorNegocio } from '../../errors/ErrorNegocio.js';
import type { UserContext } from '../../lib/context.js';
import {
  bind,
  loadQueryCatalog,
  requireQuery,
  type QueryCatalog,
  type QueryDefinition,
} from './loader.js';
import {
  toApiVehicleType,
  toDbVehicleType,
  type VehicleItem,
  type VehicleType,
} from './vehicle.js';

/**
 * Catálogo del subsistema, cargado una sola vez al importar el módulo (los BO
 * reflejables solo reciben `(db, userContext)`, Art. 4.5). En el build, el
 * `queries.yaml` se copia a `dist/` con la misma ruta relativa.
 */
const QUERIES: QueryCatalog = loadQueryCatalog(
  fileURLToPath(new URL('./queries.yaml', import.meta.url)),
);

const require = (name: string): QueryDefinition => requireQuery(QUERIES, name);

/** Mínimo común de `Database` y `PoolClient` para consultar. */
interface Consultador {
  query<T extends QueryResultRow = QueryResultRow>(
    text: string,
    params?: unknown[],
  ): Promise<QueryResult<T>>;
}

/** Entrada de `CREATE_VEHICLE`. */
export interface CrearVehiculoInput {
  readonly driverId: string;
  readonly brand: string;
  readonly model: string;
  readonly year: number;
  readonly plate: string;
  readonly color: string;
  readonly vehicleType: VehicleType;
}

/** Entrada de `EDIT_VEHICLE` (solo se aplican los campos presentes). */
export interface EditarVehiculoInput {
  readonly vehicleId: string;
  readonly brand?: string;
  readonly model?: string;
  readonly year?: number;
  readonly plate?: string;
  readonly color?: string;
  readonly vehicleType?: VehicleType;
}

/** Entrada de `SET_VEHICLE_ACTIVE`. */
export interface CambiarEstadoVehiculoInput {
  readonly vehicleId: string;
  readonly isActive: boolean;
}

interface VehiculoRow extends QueryResultRow {
  id: string;
  conductor_id: string;
  marca: string;
  modelo: string;
  anio: number;
  placa: string;
  color: string;
  tipo_vehiculo: string;
  activo: boolean;
  created_at: Date;
  updated_at: Date;
}

interface IdRow extends QueryResultRow {
  id: string;
}

/** UUID nulo: comodín de `ExisteOtraPlaca` cuando aún no hay vehículo (alta). */
const UUID_NULO = '00000000-0000-0000-0000-000000000000';

/** Traduce la fila de `vehiculo` a `VehicleItem` (Art. 4.4). */
const aVehiculo = (fila: VehiculoRow): VehicleItem => ({
  id: fila.id,
  driverId: fila.conductor_id,
  brand: fila.marca,
  model: fila.modelo,
  year: fila.anio,
  plate: fila.placa,
  color: fila.color,
  vehicleType: toApiVehicleType(fila.tipo_vehiculo),
  isActive: fila.activo,
  createdAt: fila.created_at.toISOString(),
  updatedAt: fila.updated_at.toISOString(),
});

const esViolacionUnica = (error: unknown): boolean =>
  typeof error === 'object' && error !== null && (error as { code?: string }).code === '23505';

const firstRow = <T extends QueryResultRow>(result: QueryResult<T>): T => {
  const row = result.rows[0];
  if (row === undefined) throw new Error('Se esperaba una fila y no llegó ninguna');
  return row;
};

/**
 * BO reflejable del subsistema Fleet para la tabla `vehiculo` (spec 012).
 *
 * Constructor `(db, userContext)` y métodos en el prototipo (Art. 4.5); traduce
 * a inglés `camelCase` (Art. 4.4). `vehiculo` es su tabla escrita; nunca borra
 * filas: la baja es lógica (`activo`, Art. 2.4). El vehículo es 1:1 con su
 * conductor (`conductor_id` UNIQUE).
 */
export class Vehiculo {
  private readonly db: Database;

  constructor(db: Database, _userContext: UserContext) {
    this.db = db;
  }

  /** `CREATE_VEHICLE`: alta de un vehículo activo para un conductor existente. */
  async crearVehiculo(input: CrearVehiculoInput): Promise<VehicleItem> {
    const placa = input.plate.toUpperCase();
    try {
      const id = await this.db.transaction(async (client) => {
        await this.obtenerConductor(client, input.driverId);
        await this.exigirConductorSinVehiculo(client, input.driverId);
        await this.exigirPlacaLibre(client, placa, UUID_NULO);
        const insertar = require('InsertarVehiculo');
        const creado = await client.query<IdRow>(
          insertar.sql,
          bind(insertar, {
            conductorId: input.driverId,
            marca: input.brand,
            modelo: input.model,
            anio: input.year,
            placa,
            color: input.color,
            tipoVehiculo: toDbVehicleType(input.vehicleType),
          }),
        );
        return firstRow(creado).id;
      });
      return aVehiculo(await this.obtener(id));
    } catch (error) {
      if (error instanceof ErrorNegocio) throw error;
      if (esViolacionUnica(error)) throw this.conflictoPlaca();
      throw error;
    }
  }

  /** `EDIT_VEHICLE`: actualiza solo los campos presentes (lee, mezcla, escribe). */
  async editarVehiculo(input: EditarVehiculoInput): Promise<VehicleItem> {
    const placa = input.plate === undefined ? undefined : input.plate.toUpperCase();
    try {
      await this.db.transaction(async (client) => {
        const actual = await this.obtenerCon(client, input.vehicleId);
        if (placa !== undefined) await this.exigirPlacaLibre(client, placa, input.vehicleId);
        const actualizar = require('ActualizarVehiculo');
        await client.query(
          actualizar.sql,
          bind(actualizar, {
            marca: input.brand ?? actual.marca,
            modelo: input.model ?? actual.modelo,
            anio: input.year ?? actual.anio,
            placa: placa ?? actual.placa,
            color: input.color ?? actual.color,
            tipoVehiculo:
              input.vehicleType === undefined
                ? actual.tipo_vehiculo
                : toDbVehicleType(input.vehicleType),
            vehiculoId: input.vehicleId,
          }),
        );
      });
    } catch (error) {
      if (error instanceof ErrorNegocio) throw error;
      if (esViolacionUnica(error)) throw this.conflictoPlaca();
      throw error;
    }
    return aVehiculo(await this.obtener(input.vehicleId));
  }

  /** `SET_VEHICLE_ACTIVE`: baja lógica idempotente, sin reescribir si no cambia. */
  async cambiarEstadoVehiculo(input: CambiarEstadoVehiculoInput): Promise<VehicleItem> {
    const actual = await this.obtener(input.vehicleId);
    if (actual.activo === input.isActive) return aVehiculo(actual);

    const actualizar = require('ActualizarVehiculoActivo');
    await this.db.query(
      actualizar.sql,
      bind(actualizar, { activo: input.isActive, vehiculoId: input.vehicleId }),
    );
    return aVehiculo(await this.obtener(input.vehicleId));
  }

  /** Vehículo por id o `404 NOT_FOUND`. */
  private async obtener(vehiculoId: string): Promise<VehiculoRow> {
    return this.obtenerCon(this.db, vehiculoId);
  }

  private async obtenerCon(client: Consultador, vehiculoId: string): Promise<VehiculoRow> {
    const query = require('ObtenerVehiculoPorId');
    const result = await client.query<VehiculoRow>(query.sql, bind(query, { vehiculoId }));
    const fila = result.rows[0];
    if (fila === undefined) throw ErrorNegocio.notFound('Vehículo no encontrado');
    return fila;
  }

  /** El conductor existe o `404 NOT_FOUND`. */
  private async obtenerConductor(client: Consultador, conductorId: string): Promise<IdRow> {
    const query = require('ObtenerConductorPorId');
    const result = await client.query<IdRow>(query.sql, bind(query, { conductorId }));
    const fila = result.rows[0];
    if (fila === undefined) throw ErrorNegocio.notFound('Conductor no encontrado');
    return fila;
  }

  /** El conductor aún no tiene vehículo o `409 CONFLICT` (1:1, `conductor_id` UNIQUE). */
  private async exigirConductorSinVehiculo(
    client: Consultador,
    conductorId: string,
  ): Promise<void> {
    const query = require('ExisteVehiculoParaConductor');
    const result = await client.query<IdRow>(query.sql, bind(query, { conductorId }));
    if (result.rowCount !== 0) {
      throw ErrorNegocio.conflict('El conductor ya tiene un vehículo asignado');
    }
  }

  /** La placa no la usa otro vehículo o `409 CONFLICT`. */
  private async exigirPlacaLibre(
    client: Consultador,
    placa: string,
    vehiculoId: string,
  ): Promise<void> {
    const query = require('ExisteOtraPlaca');
    const result = await client.query<IdRow>(query.sql, bind(query, { placa, vehiculoId }));
    if (result.rowCount !== 0) throw this.conflictoPlaca();
  }

  private conflictoPlaca(): ErrorNegocio {
    return ErrorNegocio.conflict('La placa ya está registrada');
  }
}

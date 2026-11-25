import { fileURLToPath } from 'node:url';
import type { QueryResult, QueryResultRow } from 'pg';
import type { Database } from '../../database/Database.js';
import { ErrorNegocio } from '../../errors/ErrorNegocio.js';
import type { UserContext } from '../../lib/context.js';
import { requireIdentity, type PersonaContext } from '../../lib/identity.js';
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

/** Un conductor con su vehículo 1:1 (o `null`), en inglés `camelCase` (Art. 4.4). */
export interface DriverItem {
  readonly id: string;
  readonly personaId: string;
  readonly userId: string;
  readonly email: string;
  readonly fullName: string;
  readonly license: string;
  readonly isAvailable: boolean;
  readonly isActive: boolean;
  readonly averageRating: number;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly vehicle: VehicleItem | null;
}

/** Entrada de `LIST_DRIVERS` (todos los filtros opcionales). */
export interface ListarConductoresInput {
  readonly isActive?: boolean;
  readonly isAvailable?: boolean;
  readonly vehicleType?: VehicleType;
  readonly page?: number;
  readonly pageSize?: number;
}

/** Respuesta de `LIST_DRIVERS`. */
export interface ListarConductoresData {
  readonly items: DriverItem[];
  readonly page: number;
  readonly pageSize: number;
  readonly total: number;
}

/** Entrada de `CREATE_DRIVER`. */
export interface CrearConductorInput {
  readonly userId: string;
  readonly license: string;
}

/** Entrada de `EDIT_DRIVER` (solo se aplican los campos presentes). */
export interface EditarConductorInput {
  readonly driverId: string;
  readonly license?: string;
  readonly isAvailable?: boolean;
}

/** Entrada de `SET_DRIVER_ACTIVE`. */
export interface CambiarEstadoConductorInput {
  readonly driverId: string;
  readonly isActive: boolean;
}

interface ConductorRow extends QueryResultRow {
  id: string;
  persona_id: string;
  licencia: string;
  disponible: boolean;
  activo: boolean;
  calificacion_promedio: string;
  created_at: Date;
  updated_at: Date;
  vehiculo_id: string | null;
  marca: string | null;
  modelo: string | null;
  anio: number | null;
  placa: string | null;
  color: string | null;
  tipo_vehiculo: string | null;
  vehiculo_activo: boolean | null;
  vehiculo_created_at: Date | null;
  vehiculo_updated_at: Date | null;
}

interface IdRow extends QueryResultRow {
  id: string;
}

interface TotalRow extends QueryResultRow {
  total: number;
}

const PAGE_SIZE_DEFAULT = 20;
const PAGE_SIZE_MAX = 100;

/** Traduce el vehículo del `LEFT JOIN` a `VehicleItem` (o `null` si no hay). */
const aVehiculo = (fila: ConductorRow): VehicleItem | null =>
  fila.vehiculo_id === null
    ? null
    : {
        id: fila.vehiculo_id,
        driverId: fila.id,
        brand: fila.marca ?? '',
        model: fila.modelo ?? '',
        year: fila.anio ?? 0,
        plate: fila.placa ?? '',
        color: fila.color ?? '',
        vehicleType: toApiVehicleType(fila.tipo_vehiculo ?? ''),
        isActive: fila.vehiculo_activo ?? true,
        createdAt: (fila.vehiculo_created_at ?? fila.created_at).toISOString(),
        updatedAt: (fila.vehiculo_updated_at ?? fila.updated_at).toISOString(),
      };

/** Combina la fila de `conductor` con la identidad resuelta por gRPC (Art. 4.4). */
const aConductor = (fila: ConductorRow, persona: PersonaContext | undefined): DriverItem => ({
  id: fila.id,
  personaId: fila.persona_id,
  userId: persona?.userId ?? '',
  email: persona?.email ?? '',
  fullName: persona?.fullName ?? '',
  license: fila.licencia,
  isAvailable: fila.disponible,
  isActive: fila.activo,
  averageRating: Number(fila.calificacion_promedio),
  createdAt: fila.created_at.toISOString(),
  updatedAt: fila.updated_at.toISOString(),
  vehicle: aVehiculo(fila),
});

const esViolacionUnica = (error: unknown): boolean =>
  typeof error === 'object' && error !== null && (error as { code?: string }).code === '23505';

const esViolacionForanea = (error: unknown): boolean =>
  typeof error === 'object' && error !== null && (error as { code?: string }).code === '23503';

const firstRow = <T extends QueryResultRow>(result: QueryResult<T>): T => {
  const row = result.rows[0];
  if (row === undefined) throw new Error('Se esperaba una fila y no llegó ninguna');
  return row;
};

/**
 * BO reflejable del subsistema Fleet para la tabla `conductor` (spec 012).
 *
 * Constructor `(db, userContext)` y métodos en el prototipo (Art. 4.5); traduce
 * a inglés `camelCase` (Art. 4.4). `conductor` es su tabla escrita; la identidad
 * de la persona llega por gRPC vía el puerto `lib/identity.ts` (Art. 1.2, 1.3).
 * Nunca borra filas: la baja es lógica (`activo`, Art. 2.4).
 */
export class Conductor {
  private readonly db: Database;

  constructor(db: Database, _userContext: UserContext) {
    this.db = db;
  }

  /** `LIST_DRIVERS`: listado paginado con identidad en lote y vehículo 1:1. */
  async listarConductores(input: ListarConductoresInput = {}): Promise<ListarConductoresData> {
    const page = input.page ?? 1;
    const pageSize = Math.min(input.pageSize ?? PAGE_SIZE_DEFAULT, PAGE_SIZE_MAX);
    const desplazamiento = (page - 1) * pageSize;
    const activo = input.isActive ?? null;
    const disponible = input.isAvailable ?? null;
    const tipoVehiculo =
      input.vehicleType === undefined ? null : toDbVehicleType(input.vehicleType);

    const listar = require('ListarConductores');
    const contar = require('ContarConductores');
    const [conductores, total] = await Promise.all([
      this.db.query<ConductorRow>(
        listar.sql,
        bind(listar, { activo, disponible, tipoVehiculo, limite: pageSize, desplazamiento }),
      ),
      this.db.query<TotalRow>(contar.sql, bind(contar, { activo, disponible, tipoVehiculo })),
    ]);

    const porPersona = await this.identidades(conductores.rows.map((fila) => fila.persona_id));

    return {
      items: conductores.rows.map((fila) => aConductor(fila, porPersona.get(fila.persona_id))),
      page,
      pageSize,
      total: total.rows[0]?.total ?? 0,
    };
  }

  /** `CREATE_DRIVER`: alta de un conductor activo y disponible para una persona. */
  async crearConductor(input: CrearConductorInput): Promise<DriverItem> {
    const contexto = await this.resolverUsuario(input.userId);
    if (contexto === undefined) throw ErrorNegocio.notFound('El usuario indicado no existe');
    if (!contexto.active) throw ErrorNegocio.conflict('El usuario está inactivo');

    try {
      const id = await this.db.transaction(async (client) => {
        await this.exigirPersonaSinConductor(client, contexto.personaId);
        const insertar = require('InsertarConductor');
        const creada = await client.query<IdRow>(
          insertar.sql,
          bind(insertar, { personaId: contexto.personaId, licencia: input.license }),
        );
        return firstRow(creada).id;
      });
      return aConductor(await this.obtener(id), contexto);
    } catch (error) {
      if (error instanceof ErrorNegocio) throw error;
      if (esViolacionUnica(error)) throw this.conflictoLicencia();
      if (esViolacionForanea(error)) throw ErrorNegocio.notFound('El usuario indicado no existe');
      throw error;
    }
  }

  /** `EDIT_DRIVER`: actualiza solo los campos presentes (lee, mezcla, escribe). */
  async editarConductor(input: EditarConductorInput): Promise<DriverItem> {
    try {
      await this.db.transaction(async (client) => {
        const actual = await this.obtenerCon(client, input.driverId);
        const actualizar = require('ActualizarConductor');
        await client.query(
          actualizar.sql,
          bind(actualizar, {
            licencia: input.license ?? actual.licencia,
            disponible: input.isAvailable ?? actual.disponible,
            conductorId: input.driverId,
          }),
        );
      });
    } catch (error) {
      if (error instanceof ErrorNegocio) throw error;
      if (esViolacionUnica(error)) throw this.conflictoLicencia();
      throw error;
    }
    return this.enriquecer(await this.obtener(input.driverId));
  }

  /** `SET_DRIVER_ACTIVE`: baja lógica idempotente, sin reescribir si no cambia. */
  async cambiarEstadoConductor(input: CambiarEstadoConductorInput): Promise<DriverItem> {
    const actual = await this.obtener(input.driverId);
    if (actual.activo === input.isActive) return this.enriquecer(actual);

    const actualizar = require('ActualizarConductorActivo');
    await this.db.query(
      actualizar.sql,
      bind(actualizar, { activo: input.isActive, conductorId: input.driverId }),
    );
    return this.enriquecer(await this.obtener(input.driverId));
  }

  /** Resuelve la identidad de varias personas en **una sola** llamada (NFR-006). */
  private async identidades(personaIds: string[]): Promise<Map<string, PersonaContext>> {
    if (personaIds.length === 0) return new Map();
    const identity = requireIdentity();
    try {
      const personas = await identity.getPersonasContext(personaIds);
      return new Map(personas.map((persona) => [persona.personaId, persona]));
    } catch {
      throw ErrorNegocio.serviceUnavailable('No se pudo resolver la identidad de los conductores');
    }
  }

  /** `GetUserContext(userId)` por el puerto; degrada con 503 si falla (NFR-006). */
  private async resolverUsuario(
    userId: string,
  ): Promise<(PersonaContext & { found: boolean }) | undefined> {
    const identity = requireIdentity();
    try {
      return await identity.getUserContext(userId);
    } catch {
      throw ErrorNegocio.serviceUnavailable('No se pudo resolver la identidad del usuario');
    }
  }

  /** Relee la identidad del conductor por gRPC y arma el `DriverItem`. */
  private async enriquecer(fila: ConductorRow): Promise<DriverItem> {
    const porPersona = await this.identidades([fila.persona_id]);
    return aConductor(fila, porPersona.get(fila.persona_id));
  }

  /** Conductor por id o `404 NOT_FOUND`. */
  private async obtener(driverId: string): Promise<ConductorRow> {
    return this.obtenerCon(this.db, driverId);
  }

  private async obtenerCon(client: Consultador, driverId: string): Promise<ConductorRow> {
    const query = require('ObtenerConductorPorId');
    const result = await client.query<ConductorRow>(
      query.sql,
      bind(query, { conductorId: driverId }),
    );
    const fila = result.rows[0];
    if (fila === undefined) throw ErrorNegocio.notFound('Conductor no encontrado');
    return fila;
  }

  /** La persona aún no es conductor o `409 CONFLICT` (unicidad `persona_id`). */
  private async exigirPersonaSinConductor(client: Consultador, personaId: string): Promise<void> {
    const query = require('ExisteConductorParaPersona');
    const result = await client.query<IdRow>(query.sql, bind(query, { personaId }));
    if (result.rowCount !== 0) {
      throw ErrorNegocio.conflict('La persona ya está registrada como conductor');
    }
  }

  private conflictoLicencia(): ErrorNegocio {
    return ErrorNegocio.conflict('La licencia ya está registrada');
  }
}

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

/** Una zona con su ciudad y estado, en inglés `camelCase` (Art. 4.4). */
export interface ZonaItem {
  readonly id: number;
  readonly name: string;
  readonly cityId: number;
  readonly cityName: string;
  readonly stateId: number;
  readonly stateName: string;
  readonly lat: number | null;
  readonly lng: number | null;
  readonly isActive: boolean;
  readonly createdAt: string;
  readonly updatedAt: string;
}

/** Entrada de `LIST_ZONES` (todos los filtros opcionales). */
export interface ListarZonasInput {
  readonly cityId?: number;
  readonly isActive?: boolean;
  readonly page?: number;
  readonly pageSize?: number;
}

/** Respuesta de `LIST_ZONES`. */
export interface ListarZonasData {
  readonly items: ZonaItem[];
  readonly page: number;
  readonly pageSize: number;
  readonly total: number;
}

/** Entrada de `CREATE_ZONE`. */
export interface CrearZonaInput {
  readonly cityId: number;
  readonly name: string;
}

/** Entrada de `EDIT_ZONE`. */
export interface EditarZonaInput {
  readonly zoneId: number;
  readonly name: string;
}

/** Entrada de `SET_ZONE_ACTIVE`. */
export interface CambiarEstadoZonaInput {
  readonly zoneId: number;
  readonly isActive: boolean;
}

interface ZonaRow extends QueryResultRow {
  id: number;
  nombre: string;
  ciudad_id: number;
  ciudad: string;
  entidad_federal_id: number;
  entidad_federal: string;
  lat: string | number | null;
  lng: string | number | null;
  activo: boolean;
  created_at: Date;
  updated_at: Date;
}

interface IdRow extends QueryResultRow {
  id: number;
}

interface TotalRow extends QueryResultRow {
  total: number;
}

const PAGE_SIZE_DEFAULT = 20;
const PAGE_SIZE_MAX = 100;

/** Traduce una fila de `zona` a la forma inglesa plana (Art. 4.4). */
const aZona = (fila: ZonaRow): ZonaItem => ({
  id: fila.id,
  name: fila.nombre,
  cityId: fila.ciudad_id,
  cityName: fila.ciudad,
  stateId: fila.entidad_federal_id,
  stateName: fila.entidad_federal,
  lat: fila.lat == null ? null : Number(fila.lat),
  lng: fila.lng == null ? null : Number(fila.lng),
  isActive: fila.activo,
  createdAt: fila.created_at.toISOString(),
  updatedAt: fila.updated_at.toISOString(),
});

/** Violación de unicidad de PostgreSQL (`uq_zona`). */
const esViolacionUnica = (error: unknown): boolean =>
  typeof error === 'object' && error !== null && (error as { code?: string }).code === '23505';

const firstRow = <T extends QueryResultRow>(result: QueryResult<T>): T => {
  const row = result.rows[0];
  if (row === undefined) throw new Error('Se esperaba una fila y no llegó ninguna');
  return row;
};

/**
 * BO reflejable del subsistema Trips para la tabla `zona` (spec 011).
 *
 * Constructor `(db, userContext)` y métodos en el prototipo (Art. 4.5); traduce
 * a inglés `camelCase` (Art. 4.4). `zona` es su única tabla escrita; `ciudad` y
 * `entidad_federal` solo se leen (Art. 1.3). Nunca borra filas: la baja es lógica
 * (`activo`, Art. 2.4).
 */
export class Zona {
  private readonly db: Database;

  constructor(db: Database, _userContext: UserContext) {
    this.db = db;
  }

  /** `LIST_ZONES`: listado paginado con filtros opcionales de ciudad y estado. */
  async listarZonas(input: ListarZonasInput = {}): Promise<ListarZonasData> {
    const page = input.page ?? 1;
    const pageSize = Math.min(input.pageSize ?? PAGE_SIZE_DEFAULT, PAGE_SIZE_MAX);
    const desplazamiento = (page - 1) * pageSize;
    const ciudadId = input.cityId ?? null;
    const activo = input.isActive ?? null;

    const listar = require('ListarZonas');
    const contar = require('ContarZonas');
    const [zonas, total] = await Promise.all([
      this.db.query<ZonaRow>(
        listar.sql,
        bind(listar, { ciudadId, activo, limite: pageSize, desplazamiento }),
      ),
      this.db.query<TotalRow>(contar.sql, bind(contar, { ciudadId, activo })),
    ]);

    return {
      items: zonas.rows.map(aZona),
      page,
      pageSize,
      total: total.rows[0]?.total ?? 0,
    };
  }

  /** `CREATE_ZONE`: alta de una zona activa en una ciudad existente. */
  async crearZona(input: CrearZonaInput): Promise<ZonaItem> {
    try {
      const id = await this.db.transaction(async (client) => {
        await this.exigirCiudad(client, input.cityId);
        await this.exigirNombreLibre(client, input.cityId, input.name, 0);

        const insertar = require('InsertarZona');
        const creada = await client.query<IdRow>(
          insertar.sql,
          bind(insertar, { ciudadId: input.cityId, nombre: input.name }),
        );
        return firstRow(creada).id;
      });
      return await this.obtener(id);
    } catch (error) {
      if (error instanceof ErrorNegocio) throw error;
      if (esViolacionUnica(error)) throw this.conflictoNombre(input.name);
      throw error;
    }
  }

  /** `EDIT_ZONE`: renombra una zona (la ciudad no cambia). */
  async editarZona(input: EditarZonaInput): Promise<ZonaItem> {
    try {
      const id = await this.db.transaction(async (client) => {
        const actual = await this.obtenerCon(client, input.zoneId);
        await this.exigirNombreLibre(client, actual.cityId, input.name, input.zoneId);

        const actualizar = require('ActualizarZona');
        await client.query(
          actualizar.sql,
          bind(actualizar, { nombre: input.name, zonaId: input.zoneId }),
        );
        return input.zoneId;
      });
      return await this.obtener(id);
    } catch (error) {
      if (error instanceof ErrorNegocio) throw error;
      if (esViolacionUnica(error)) throw this.conflictoNombre(input.name);
      throw error;
    }
  }

  /** `SET_ZONE_ACTIVE`: activa o desactiva una zona (baja lógica, Art. 2.4). */
  async cambiarEstadoZona(input: CambiarEstadoZonaInput): Promise<ZonaItem> {
    const actual = await this.obtener(input.zoneId);
    if (actual.isActive === input.isActive) return actual;

    const actualizar = require('ActualizarZonaActivo');
    await this.db.query(
      actualizar.sql,
      bind(actualizar, { activo: input.isActive, zonaId: input.zoneId }),
    );
    return await this.obtener(input.zoneId);
  }

  /** Zona por id o `404 NOT_FOUND`. */
  private async obtener(zoneId: number): Promise<ZonaItem> {
    return this.obtenerCon(this.db, zoneId);
  }

  private async obtenerCon(client: Consultador, zoneId: number): Promise<ZonaItem> {
    const query = require('ObtenerZonaPorId');
    const result = await client.query<ZonaRow>(query.sql, bind(query, { zonaId: zoneId }));
    const fila = result.rows[0];
    if (fila === undefined) throw ErrorNegocio.notFound('Zona no encontrada');
    return aZona(fila);
  }

  /** Ciudad existente o `404 NOT_FOUND` (solo lectura de `ciudad`, Art. 1.3). */
  private async exigirCiudad(client: Consultador, ciudadId: number): Promise<void> {
    const query = require('ObtenerCiudadPorId');
    const result = await client.query<IdRow>(query.sql, bind(query, { ciudadId }));
    if (result.rowCount === 0) throw ErrorNegocio.notFound('La ciudad indicada no existe');
  }

  /** `(ciudad_id, nombre)` libre de otra zona o `409 CONFLICT`. */
  private async exigirNombreLibre(
    client: Consultador,
    ciudadId: number,
    nombre: string,
    zonaId: number,
  ): Promise<void> {
    const query = require('ExisteOtraZonaConNombre');
    const result = await client.query<IdRow>(query.sql, bind(query, { ciudadId, nombre, zonaId }));
    if (result.rowCount !== 0) throw this.conflictoNombre(nombre);
  }

  private conflictoNombre(nombre: string): ErrorNegocio {
    return ErrorNegocio.conflict(`Ya existe una zona "${nombre}" en esa ciudad`);
  }
}

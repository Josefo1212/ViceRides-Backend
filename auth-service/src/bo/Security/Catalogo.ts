import { fileURLToPath } from 'node:url';
import type { QueryResultRow } from 'pg';
import type { Database } from '../../database/Database.js';
import type { UserContext } from '../../lib/context.js';
import {
  bind,
  loadQueryCatalog,
  requireQuery as require,
  type QueryCatalog,
  type QueryDefinition,
} from './loader.js';
import { esMetodoCritico } from './rbac-policy.js';

/**
 * Catálogo del subsistema, cargado una sola vez al importar el módulo (los BO
 * reflejables solo reciben `(db, userContext)`, Art. 4.5). En el build, el
 * `queries.yaml` se copia a `dist/` con la misma ruta relativa.
 */
const QUERIES: QueryCatalog = loadQueryCatalog(
  fileURLToPath(new URL('./queries.yaml', import.meta.url)),
);

const requireQuery = (name: string): QueryDefinition => require(QUERIES, name);

/** Un subsistema del catálogo. */
export interface SubsistemaResumen {
  readonly id: number;
  readonly name: string;
  readonly description: string | null;
  readonly active: boolean;
}

/** Una acción del catálogo con su ubicación y criticidad. */
export interface AccionResumen {
  readonly id: number;
  readonly subsystem: string;
  readonly className: string;
  readonly method: string;
  readonly action: string;
  readonly description: string | null;
  readonly active: boolean;
  readonly critical: boolean;
}

/** Filtro opcional de `LIST_ACTIONS`. */
export interface FiltroAcciones {
  readonly subsystem?: string;
  readonly className?: string;
}

/** Respuesta de `LIST_SUBSYSTEMS` (forma de `data`). */
export interface ListarSubsistemasData {
  readonly subsystems: SubsistemaResumen[];
}

/** Respuesta de `LIST_ACTIONS` (forma de `data`). */
export interface ListarAccionesData {
  readonly actions: AccionResumen[];
}

interface SubsistemaRow extends QueryResultRow {
  id: number;
  nombre: string;
  descripcion: string | null;
  activo: boolean;
}

interface AccionRow extends QueryResultRow {
  id: number;
  subsistema: string;
  clase: string;
  metodo: string;
  action: string;
  descripcion: string | null;
  activo: boolean;
}

/**
 * BO `Security.Catalogo`: lectura del catálogo de subsistemas, clases y
 * acciones (spec 006). Constructor `(db, userContext)` y métodos de clase
 * (Art. 4.5). Traduce a inglés `camelCase` (Art. 4.4).
 */
export class Catalogo {
  private readonly db: Database;

  constructor(db: Database, _userContext: UserContext) {
    this.db = db;
  }

  /** `LIST_SUBSYSTEMS`: subsistemas del catálogo. */
  async listarSubsistemas(): Promise<ListarSubsistemasData> {
    const query = requireQuery('ListarSubsistemas');
    const result = await this.db.query<SubsistemaRow>(query.sql);
    return {
      subsystems: result.rows.map((fila) => ({
        id: fila.id,
        name: fila.nombre,
        description: fila.descripcion,
        active: fila.activo,
      })),
    };
  }

  /** `LIST_ACTIONS`: acciones del catálogo, con filtros opcionales. */
  async listarAcciones(filtro: FiltroAcciones = {}): Promise<ListarAccionesData> {
    const query = requireQuery('ListarAcciones');
    const result = await this.db.query<AccionRow>(
      query.sql,
      bind(query, {
        subsistema: filtro.subsystem ?? null,
        clase: filtro.className ?? null,
      }),
    );
    return {
      actions: result.rows.map((fila) => ({
        id: fila.id,
        subsystem: fila.subsistema,
        className: fila.clase,
        method: fila.metodo,
        action: fila.action,
        description: fila.descripcion,
        active: fila.activo,
        critical: esMetodoCritico(fila.action),
      })),
    };
  }
}

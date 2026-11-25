import { fileURLToPath } from 'node:url';
import type { QueryResultRow } from 'pg';
import type { Database } from '../../database/Database.js';
import { ErrorNegocio } from '../../errors/ErrorNegocio.js';
import type { UserContext } from '../../lib/context.js';
import {
  bind,
  loadQueryCatalog,
  requireQuery as require,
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

const requireQuery = (name: string): QueryDefinition => require(QUERIES, name);

/** Entrada de `GET_MY_MENU` (spec 009). */
export interface MiMenuInput {
  /** Perfil activo del front; si falta, se usa la unión de la sesión. */
  readonly profileId?: number;
}

/** Una opción de menú (forma inglesa `camelCase`, Art. 4.4). */
export interface OpcionMenu {
  readonly id: number;
  readonly name: string;
  readonly route: string;
  readonly description: string | null;
  readonly subsystem: string;
  readonly menu: string | null;
  readonly icon: string | null;
}

/** Respuesta de `GET_MY_MENU` (forma de `data`). */
export interface MiMenuData {
  readonly options: OpcionMenu[];
}

interface OpcionRow extends QueryResultRow {
  id: number;
  nombre: string;
  ruta_frontend: string;
  descripcion: string | null;
  subsistema: string;
  menu: string | null;
  icono: string | null;
}

/**
 * BO `Security.Menu`: opciones de menú de los perfiles de la sesión (spec 009),
 * espejo de `Security/Menu/getOptions(perfilId)` del backend de referencia.
 * Constructor `(db, userContext)` y método de clase (Art. 4.5). Traduce a inglés
 * `camelCase` (Art. 4.4).
 *
 * El **perfil activo** es contexto de navegación, no frontera de autorización: el
 * RBAC autoriza por la **unión** de `userContext.perfiles`; aquí solo se acota la
 * lectura al perfil pedido, validando que pertenezca a la sesión (`403` si no).
 */
export class Menu {
  private readonly db: Database;
  private readonly userContext: UserContext;

  constructor(db: Database, userContext: UserContext) {
    this.db = db;
    this.userContext = userContext;
  }

  /** `GET_MY_MENU`: opciones del perfil pedido, o la unión de la sesión. */
  async miMenu(input: MiMenuInput = {}): Promise<MiMenuData> {
    const perfiles = this.userContext.perfiles;
    const profileId = input?.profileId;

    let ids: number[];
    if (profileId === undefined) {
      ids = [...perfiles];
    } else {
      if (!perfiles.includes(profileId)) {
        throw ErrorNegocio.forbidden('El perfil no pertenece a la sesión');
      }
      ids = [profileId];
    }

    // Sin perfiles no hay menú que resolver (menú anónimo vacío, como el de
    // referencia); no se consulta la base.
    if (ids.length === 0) return { options: [] };

    const query = requireQuery('ObtenerMenuPerfiles');
    const result = await this.db.query<OpcionRow>(query.sql, bind(query, { perfilIds: ids }));

    return {
      options: result.rows.map((fila) => ({
        id: fila.id,
        name: fila.nombre,
        route: fila.ruta_frontend,
        description: fila.descripcion,
        subsystem: fila.subsistema,
        menu: fila.menu,
        icon: fila.icono,
      })),
    };
  }
}

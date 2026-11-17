import { fileURLToPath } from 'node:url';
import type { QueryResultRow } from 'pg';
import type { Database } from '../../database/Database.js';
import { ErrorNegocio } from '../../errors/ErrorNegocio.js';
import type { UserContext } from '../../lib/context.js';
import { bind, loadQueryCatalog, type QueryCatalog, type QueryDefinition } from './loader.js';

/**
 * Catálogo del subsistema, cargado una sola vez al importar el módulo (los BO
 * reflejables solo reciben `(db, userContext)`, Art. 4.5). En el build, el
 * `queries.yaml` se copia a `dist/` con la misma ruta relativa.
 */
const QUERIES: QueryCatalog = loadQueryCatalog(
  fileURLToPath(new URL('./queries.yaml', import.meta.url)),
);

/** Obtiene la definición de una consulta del catálogo o falla si falta. */
const requireQuery = (name: string): QueryDefinition => {
  const definition = QUERIES[name];
  if (definition === undefined) {
    throw new Error(`Consulta "${name}" ausente del catálogo de Security`);
  }
  return definition;
};

/** Datos públicos del usuario autenticado (respuesta de `GET_MY_PROFILE`). */
export interface MiPerfil {
  readonly id: string;
  readonly email: string;
  readonly username: string;
  readonly profiles: { readonly id: number; readonly name: string }[];
}

interface UsuarioRow extends QueryResultRow {
  id: string;
  username: string;
  activo: boolean;
  email: string;
}

interface PerfilRow extends QueryResultRow {
  id: number;
  nombre_perfil: string;
}

/**
 * Primer BO **reflejable** del subsistema Security: constructor `(db,
 * userContext)` y métodos de clase (Art. 4.5). Traduce a inglés `camelCase`
 * (Art. 4.4) y nunca expone hash ni tokens.
 */
export class Perfil {
  private readonly db: Database;
  private readonly userContext: UserContext;

  constructor(db: Database, userContext: UserContext) {
    this.db = db;
    this.userContext = userContext;
  }

  /** Datos públicos del usuario autenticado (action `GET_MY_PROFILE`). */
  async miPerfil(): Promise<MiPerfil> {
    const usuarioQuery = requireQuery('ObtenerUsuarioSesion');
    const perfilesQuery = requireQuery('ObtenerPerfiles');

    const usuario = await this.db.query<UsuarioRow>(
      usuarioQuery.sql,
      bind(usuarioQuery, { usuarioId: this.userContext.usuarioId }),
    );
    const row = usuario.rows[0];
    if (row === undefined) {
      throw ErrorNegocio.notFound('Usuario no encontrado');
    }

    const perfiles = await this.db.query<PerfilRow>(
      perfilesQuery.sql,
      bind(perfilesQuery, { usuarioId: this.userContext.usuarioId }),
    );

    return {
      id: row.id,
      email: row.email,
      username: row.username,
      profiles: perfiles.rows.map((perfil) => ({ id: perfil.id, name: perfil.nombre_perfil })),
    };
  }
}

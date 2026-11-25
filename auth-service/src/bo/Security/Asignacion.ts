import { fileURLToPath } from 'node:url';
import type { QueryResult, QueryResultRow } from 'pg';
import type { Database } from '../../database/Database.js';
import { ErrorNegocio } from '../../errors/ErrorNegocio.js';
import type { UserContext } from '../../lib/context.js';
import { notifyInvalidation } from '../../lib/invalidation.js';
import { bind, loadQueryCatalog, type QueryCatalog, type QueryDefinition } from './loader.js';
import { PERFIL_PROTEGIDO, PERFILES_PRIVILEGIADOS } from './rbac-policy.js';

/** Mínimo común de `Database` y `PoolClient` para consultar (lectura/escritura). */
interface Consultador {
  query<T extends QueryResultRow = QueryResultRow>(
    text: string,
    params?: unknown[],
  ): Promise<QueryResult<T>>;
}

/** Catálogo del subsistema, cargado una sola vez al importar el módulo. */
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

/** Primera fila de un resultado, o error si la consulta no devolvió nada. */
const firstRow = <T extends QueryResultRow>(result: QueryResult<T>): T => {
  const row = result.rows[0];
  if (row === undefined) {
    throw new Error('La consulta no devolvió ninguna fila');
  }
  return row;
};

/** Entrada de `SET_USER_PROFILES`. */
export interface EstablecerPerfilesInput {
  readonly userId: string;
  readonly profileIds: number[];
}

/** Perfil del usuario (forma mínima). */
export interface PerfilDeUsuario {
  readonly id: number;
  readonly name: string;
}

/** Respuesta de `SET_USER_PROFILES`. */
export interface EstablecerPerfilesData {
  readonly userId: string;
  readonly username: string;
  readonly profiles: PerfilDeUsuario[];
}

/** Entrada de `LIST_USER_PROFILES`. */
export interface ListarPerfilesUsuarioInput {
  readonly userId: string;
}

/** Respuesta de `LIST_USER_PROFILES` (incluye inactivos con su estado). */
export interface ListarPerfilesUsuarioData {
  readonly userId: string;
  readonly username: string;
  readonly active: boolean;
  readonly profiles: { readonly id: number; readonly name: string; readonly active: boolean }[];
}

interface UsuarioRow extends QueryResultRow {
  id: string;
  username: string;
  activo: boolean;
}

interface PerfilRow extends QueryResultRow {
  id: number;
  nombre_perfil: string;
  activo: boolean;
}

interface PerfilUsuarioRow extends QueryResultRow {
  perfil_id: number;
  nombre_perfil: string;
  activo: boolean;
}

interface IdRow extends QueryResultRow {
  id: number;
}

/**
 * BO reflejable `Security.Asignacion`: asignación administrada de perfiles a
 * usuarios (spec 006, FR-013/FR-014). Constructor `(db, userContext)` y métodos
 * de clase (Art. 4.5). Guardas de escalada (`PERFILES_PRIVILEGIADOS`) y
 * anti-bloqueo (último `Superusuario` activo).
 */
export class Asignacion {
  private readonly db: Database;
  private readonly userContext: UserContext;

  constructor(db: Database, userContext: UserContext) {
    this.db = db;
    this.userContext = userContext;
  }

  /** `SET_USER_PROFILES`: reemplaza el conjunto de perfiles del usuario. */
  async establecerPerfilesUsuario(input: EstablecerPerfilesInput): Promise<EstablecerPerfilesData> {
    const resultado = await this.db.transaction(async (client) => {
      const usuario = await this.exigirUsuario(client, input.userId);

      const activosQuery = requireQuery('ObtenerPerfilesActivosPorIds');
      const activos = await client.query<PerfilRow>(
        activosQuery.sql,
        bind(activosQuery, { profileIds: input.profileIds }),
      );
      if (activos.rowCount !== input.profileIds.length) {
        throw ErrorNegocio.validation('Algún perfil indicado no existe o está inactivo');
      }

      if (
        activos.rows.some((p) => PERFILES_PRIVILEGIADOS.has(p.nombre_perfil)) &&
        !(await this.esSolicitanteSuperusuario(client))
      ) {
        throw ErrorNegocio.forbidden('Solo un Superusuario puede asignar perfiles privilegiados');
      }

      const actuales = await this.listarActuales(client, input.userId);
      const teniaSuperusuario = actuales.some((p) => p.nombre_perfil === PERFIL_PROTEGIDO);
      const tendraSuperusuario = activos.rows.some((p) => p.nombre_perfil === PERFIL_PROTEGIDO);
      if (teniaSuperusuario && !tendraSuperusuario) {
        const otrosQuery = requireQuery('ContarOtrosSuperusuariosActivos');
        const otros = await client.query<{ total: number }>(
          otrosQuery.sql,
          bind(otrosQuery, { userId: input.userId }),
        );
        if (firstRow(otros).total === 0) {
          throw ErrorNegocio.conflict('El sistema no puede quedarse sin un Superusuario activo');
        }
      }

      const eliminar = requireQuery('EliminarPerfilesUsuario');
      await client.query(eliminar.sql, bind(eliminar, { userId: input.userId }));

      const insertar = requireQuery('InsertarPerfilesUsuario');
      await client.query(
        insertar.sql,
        bind(insertar, { userId: input.userId, profileIds: input.profileIds }),
      );

      const finales = await this.listarActuales(client, input.userId);
      return { usuario, finales };
    });

    await notifyInvalidation({ kind: 'user-tokens', userId: input.userId });
    return {
      userId: resultado.usuario.id,
      username: resultado.usuario.username,
      profiles: resultado.finales.map((p) => ({ id: p.perfil_id, name: p.nombre_perfil })),
    };
  }

  /** `LIST_USER_PROFILES`: perfiles del usuario, incluidos los inactivos. */
  async listarPerfilesDeUsuario(
    input: ListarPerfilesUsuarioInput,
  ): Promise<ListarPerfilesUsuarioData> {
    const usuario = await this.exigirUsuario(this.db, input.userId);
    const perfiles = await this.listarActuales(this.db, input.userId);
    return {
      userId: usuario.id,
      username: usuario.username,
      active: usuario.activo,
      profiles: perfiles.map((p) => ({
        id: p.perfil_id,
        name: p.nombre_perfil,
        active: p.activo,
      })),
    };
  }

  /** `404` si el usuario no existe. */
  private async exigirUsuario(client: Consultador, userId: string): Promise<UsuarioRow> {
    const query = requireQuery('ExisteUsuario');
    const result = await client.query<UsuarioRow>(query.sql, bind(query, { userId }));
    const fila = result.rows[0];
    if (fila === undefined) {
      throw ErrorNegocio.notFound('Usuario no encontrado');
    }
    return fila;
  }

  /** `true` si el solicitante tiene el perfil `Superusuario` (según su sesión). */
  private async esSolicitanteSuperusuario(client: Consultador): Promise<boolean> {
    const query = requireQuery('ObtenerPerfilPorNombre');
    const result = await client.query<IdRow>(
      query.sql,
      bind(query, { nombrePerfil: PERFIL_PROTEGIDO }),
    );
    const fila = result.rows[0];
    return fila !== undefined && this.userContext.perfiles.includes(fila.id);
  }

  /** Perfiles actuales del usuario (incluye inactivos). */
  private async listarActuales(client: Consultador, userId: string): Promise<PerfilUsuarioRow[]> {
    const query = requireQuery('ObtenerPerfilesUsuario');
    const result = await client.query<PerfilUsuarioRow>(query.sql, bind(query, { userId }));
    return result.rows;
  }
}

import { fileURLToPath } from 'node:url';
import type { QueryResult, QueryResultRow } from 'pg';
import type { Database } from '../../database/Database.js';
import { ErrorNegocio } from '../../errors/ErrorNegocio.js';
import type { UserContext } from '../../lib/context.js';
import { notifyInvalidation } from '../../lib/invalidation.js';
import { bind, loadQueryCatalog, type QueryCatalog, type QueryDefinition } from './loader.js';
import {
  PERMISOS_BASE,
  esAutoAsignable,
  esMetodoCritico,
  esPerfilProtegido,
} from './rbac-policy.js';

/** Mínimo común de `Database` y `PoolClient` para consultar (lectura/escritura). */
interface Consultador {
  query<T extends QueryResultRow = QueryResultRow>(
    text: string,
    params?: unknown[],
  ): Promise<QueryResult<T>>;
}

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

/** Primera fila de un resultado, o error si la consulta no devolvió nada. */
const firstRow = <T extends QueryResultRow>(result: QueryResult<T>): T => {
  const row = result.rows[0];
  if (row === undefined) {
    throw new Error('La consulta no devolvió ninguna fila');
  }
  return row;
};

/** `true` si el error es una violación de unicidad de PostgreSQL. */
const esViolacionUnica = (error: unknown): boolean =>
  typeof error === 'object' && error !== null && (error as { code?: string }).code === '23505';

/** Datos públicos del usuario autenticado (respuesta de `GET_MY_PROFILE`). */
export interface MiPerfil {
  readonly id: string;
  readonly email: string;
  readonly username: string;
  readonly profiles: { readonly id: number; readonly name: string }[];
}

/** Perfil administrado (forma de `profile` en las respuestas de `006`). */
export interface PerfilAdmin {
  readonly id: number;
  readonly name: string;
  readonly description: string | null;
  readonly active: boolean;
  readonly protected: boolean;
}

/** Perfil mínimo (`profile` en `LIST_PERMISSIONS`/`GRANT_PERMISSION`). */
export interface PerfilBasico {
  readonly id: number;
  readonly name: string;
  readonly description: string | null;
}

/** Perfil administrado con su uso (`LIST_PROFILES`). */
export interface PerfilAdminResumen extends PerfilAdmin {
  readonly users: number;
  readonly activeUsers: number;
}

/** Respuesta de `LIST_PROFILES`. */
export interface ListarPerfilesData {
  readonly profiles: PerfilAdminResumen[];
}

/** Entrada de `CREATE_PROFILE`. */
export interface CrearPerfilInput {
  readonly name: string;
  readonly description?: string;
  readonly templateProfileId?: number;
}

/** Respuesta de `CREATE_PROFILE`. */
export interface CrearPerfilData {
  readonly profile: PerfilAdmin;
  readonly basePermissions: readonly string[];
}

/** Entrada de `EDIT_PROFILE`. */
export interface EditarPerfilInput {
  readonly profileId: number;
  readonly name: string;
  readonly description?: string;
}

/** Respuesta de `EDIT_PROFILE`. */
export interface EditarPerfilData {
  readonly profile: PerfilAdmin;
}

/** Entrada de `SET_PROFILE_ACTIVE`. */
export interface CambiarEstadoPerfilInput {
  readonly profileId: number;
  readonly active: boolean;
}

/** Respuesta de `SET_PROFILE_ACTIVE`. */
export interface CambiarEstadoPerfilData {
  readonly profile: PerfilAdmin;
  readonly changed: boolean;
}

/** Una acción del catálogo con lo asignado y su criticidad. */
export interface PermisoAccion {
  readonly id: number;
  readonly subsystem: string;
  readonly className: string;
  readonly method: string;
  readonly action: string;
  readonly description: string | null;
  readonly critical: boolean;
  readonly assigned: boolean;
}

/** Entrada de `LIST_PERMISSIONS`. */
export interface ListarPermisosInput {
  readonly profileId: number;
}

/** Respuesta de `LIST_PERMISSIONS`. */
export interface ListarPermisosData {
  readonly profile: PerfilBasico;
  readonly actions: PermisoAccion[];
}

/** Entrada de `GRANT_PERMISSION`/`REVOKE_PERMISSION`. */
export interface PermisoInput {
  readonly profileId: number;
  readonly action: string;
}

/** Respuesta de `GRANT_PERMISSION`. */
export interface ConcederPermisoData {
  readonly profileId: number;
  readonly profile: PerfilBasico;
  readonly action: string;
  readonly assigned: true;
  readonly alreadyAssigned: boolean;
}

/** Respuesta de `REVOKE_PERMISSION`. */
export interface RevocarPermisoData {
  readonly profileId: number;
  readonly profile: PerfilBasico;
  readonly action: string;
  readonly assigned: false;
  readonly alreadyRemoved: boolean;
}

/** Perfil asignado a un usuario (forma mínima). */
export interface PerfilAsignado {
  readonly id: number;
  readonly name: string;
}

/** Respuesta de `ACTIVATE_MY_PROFILE`/`DEACTIVATE_MY_PROFILE`. */
export interface MisPerfilesData {
  readonly profiles: PerfilAsignado[];
}

/** Entrada de `ACTIVATE_MY_PROFILE`/`DEACTIVATE_MY_PROFILE`. */
export interface MiPerfilInput {
  readonly profileId: number;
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

interface PerfilAdminRow extends QueryResultRow {
  id: number;
  nombre_perfil: string;
  descripcion: string | null;
  activo: boolean;
  usuarios?: number;
  usuarios_activos?: number;
}

interface IdRow extends QueryResultRow {
  id: number;
}

interface PermisoRow extends QueryResultRow {
  id: number;
  subsistema: string;
  clase: string;
  metodo: string;
  action: string;
  descripcion: string | null;
  asignado: boolean;
}

interface AccionRow extends QueryResultRow {
  id: number;
  subsistema: string;
  clase: string;
  metodo: string;
  action: string;
  activo: boolean;
}

interface PerfilAsignableRow extends QueryResultRow {
  id: number;
  nombre_perfil: string;
  activo: boolean;
}

/** Traduce una fila de `perfil` a la forma inglesa `camelCase` (Art. 4.4). */
const aPerfilAdmin = (fila: PerfilAdminRow): PerfilAdmin => ({
  id: fila.id,
  name: fila.nombre_perfil,
  description: fila.descripcion,
  active: fila.activo,
  protected: esPerfilProtegido(fila.nombre_perfil),
});

/**
 * BO reflejable del subsistema Security: constructor `(db, userContext)` y
 * métodos de clase (Art. 4.5). Traduce a inglés `camelCase` (Art. 4.4) y nunca
 * expone hash ni tokens. Además de `GET_MY_PROFILE`, implementa la
 * administración de perfiles de `006` (FR-004…FR-007).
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

  /** `LIST_PROFILES`: perfiles activos e inactivos con su uso y protección. */
  async listarPerfiles(): Promise<ListarPerfilesData> {
    const query = requireQuery('ListarPerfilesAdmin');
    const result = await this.db.query<PerfilAdminRow>(query.sql);
    return {
      profiles: result.rows.map((fila) => ({
        ...aPerfilAdmin(fila),
        users: fila.usuarios ?? 0,
        activeUsers: fila.usuarios_activos ?? 0,
      })),
    };
  }

  /** `CREATE_PROFILE`: crea el perfil y sus permisos base (y plantilla, si hay). */
  async crearPerfil(input: CrearPerfilInput): Promise<CrearPerfilData> {
    try {
      const fila = await this.db.transaction(async (client) => {
        await this.exigirNombreLibre(client, input.name);

        if (input.templateProfileId !== undefined) {
          const obtener = requireQuery('ObtenerPerfilPorId');
          const plantilla = await client.query<IdRow>(
            obtener.sql,
            bind(obtener, { profileId: input.templateProfileId }),
          );
          if (plantilla.rowCount === 0) {
            throw ErrorNegocio.notFound('Perfil plantilla no encontrado');
          }
        }

        const insertar = requireQuery('InsertarPerfil');
        const creado = await client.query<PerfilAdminRow>(
          insertar.sql,
          bind(insertar, { nombrePerfil: input.name, descripcion: input.description ?? null }),
        );
        const perfil = firstRow(creado);

        const base = requireQuery('InsertarPermisosBasePerfil');
        await client.query(
          base.sql,
          bind(base, { perfilId: perfil.id, acciones: [...PERMISOS_BASE] }),
        );

        if (input.templateProfileId !== undefined) {
          const clonar = requireQuery('InsertarPermisosDesdePlantilla');
          await client.query(
            clonar.sql,
            bind(clonar, { perfilDestino: perfil.id, perfilPlantilla: input.templateProfileId }),
          );
        }

        return perfil;
      });

      await notifyInvalidation({ kind: 'permissions' });
      return { profile: aPerfilAdmin(fila), basePermissions: [...PERMISOS_BASE] };
    } catch (error) {
      if (error instanceof ErrorNegocio) throw error;
      if (esViolacionUnica(error)) {
        throw ErrorNegocio.conflict(`Ya existe un perfil con el nombre "${input.name}"`);
      }
      throw error;
    }
  }

  /** `EDIT_PROFILE`: actualiza nombre y descripción (no renombra el protegido). */
  async editarPerfil(input: EditarPerfilInput): Promise<EditarPerfilData> {
    try {
      const fila = await this.db.transaction(async (client) => {
        const actual = await this.obtenerPorId(client, input.profileId);

        if (esPerfilProtegido(actual.nombre_perfil) && input.name !== actual.nombre_perfil) {
          throw ErrorNegocio.conflict('El perfil Superusuario no se puede renombrar');
        }

        const duplicado = requireQuery('ObtenerPerfilPorNombreExcepto');
        const existente = await client.query<IdRow>(
          duplicado.sql,
          bind(duplicado, { nombrePerfil: input.name, profileId: input.profileId }),
        );
        if (existente.rowCount !== 0) {
          throw ErrorNegocio.conflict(`Ya existe un perfil con el nombre "${input.name}"`);
        }

        const actualizar = requireQuery('ActualizarPerfil');
        const actualizado = await client.query<PerfilAdminRow>(
          actualizar.sql,
          bind(actualizar, {
            nombrePerfil: input.name,
            descripcion: input.description ?? null,
            profileId: input.profileId,
          }),
        );
        return firstRow(actualizado);
      });

      await notifyInvalidation({ kind: 'permissions' });
      return { profile: aPerfilAdmin(fila) };
    } catch (error) {
      if (error instanceof ErrorNegocio) throw error;
      if (esViolacionUnica(error)) {
        throw ErrorNegocio.conflict(`Ya existe un perfil con el nombre "${input.name}"`);
      }
      throw error;
    }
  }

  /** `SET_PROFILE_ACTIVE`: activa/desactiva un perfil (idempotente). */
  async cambiarEstadoPerfil(input: CambiarEstadoPerfilInput): Promise<CambiarEstadoPerfilData> {
    const resultado = await this.db.transaction(async (client) => {
      const actual = await this.obtenerPorId(client, input.profileId);

      if (!input.active && esPerfilProtegido(actual.nombre_perfil)) {
        throw ErrorNegocio.conflict('El perfil Superusuario no se puede desactivar');
      }

      const changed = actual.activo !== input.active;
      if (!changed) return { fila: actual, changed };

      const actualizar = requireQuery('ActualizarPerfilActivo');
      const actualizado = await client.query<PerfilAdminRow>(
        actualizar.sql,
        bind(actualizar, { active: input.active, profileId: input.profileId }),
      );
      return { fila: firstRow(actualizado), changed };
    });

    await notifyInvalidation({ kind: 'permissions' });
    return { profile: aPerfilAdmin(resultado.fila), changed: resultado.changed };
  }

  /** `LIST_PERMISSIONS`: catálogo activo con lo asignado al perfil. */
  async listarPermisos(input: ListarPermisosInput): Promise<ListarPermisosData> {
    const perfil = await this.obtenerBasico(this.db, input.profileId);
    const query = requireQuery('ListarPermisos');
    const result = await this.db.query<PermisoRow>(
      query.sql,
      bind(query, { profileId: input.profileId }),
    );
    return {
      profile: perfil,
      actions: result.rows.map((fila) => ({
        id: fila.id,
        subsystem: fila.subsistema,
        className: fila.clase,
        method: fila.metodo,
        action: fila.action,
        description: fila.descripcion,
        critical: esMetodoCritico(fila.action),
        assigned: fila.asignado,
      })),
    };
  }

  /** `GRANT_PERMISSION`: concede una acción a un perfil (idempotente). */
  async concederPermiso(input: PermisoInput): Promise<ConcederPermisoData> {
    const perfil = await this.obtenerBasico(this.db, input.profileId);
    const accion = await this.obtenerAccionActiva(input.action);

    const query = requireQuery('InsertarPermiso');
    const result = await this.db.query(
      query.sql,
      bind(query, { perfilId: input.profileId, metodoId: accion.id }),
    );

    await notifyInvalidation({ kind: 'permissions' });
    return {
      profileId: input.profileId,
      profile: perfil,
      action: accion.action,
      assigned: true,
      alreadyAssigned: result.rowCount === 0,
    };
  }

  /** `REVOKE_PERMISSION`: revoca una acción de un perfil (idempotente). */
  async revocarPermiso(input: PermisoInput): Promise<RevocarPermisoData> {
    const perfil = await this.obtenerBasico(this.db, input.profileId);
    const accion = await this.obtenerAccionActiva(input.action);

    if (esPerfilProtegido(perfil.name) && esMetodoCritico(accion.action)) {
      throw ErrorNegocio.conflict(
        `No se puede revocar el método crítico "${accion.action}" a Superusuario`,
      );
    }

    const query = requireQuery('EliminarPermiso');
    const result = await this.db.query(
      query.sql,
      bind(query, { perfilId: input.profileId, metodoId: accion.id }),
    );

    await notifyInvalidation({ kind: 'permissions' });
    return {
      profileId: input.profileId,
      profile: perfil,
      action: accion.action,
      assigned: false,
      alreadyRemoved: result.rowCount === 0,
    };
  }

  /** `ACTIVATE_MY_PROFILE`: el usuario activa un perfil auto-asignable. */
  async activarMiPerfil(input: MiPerfilInput): Promise<MisPerfilesData> {
    const query = requireQuery('ObtenerPerfilAsignable');
    const result = await this.db.query<PerfilAsignableRow>(
      query.sql,
      bind(query, { profileId: input.profileId }),
    );
    const fila = result.rows[0];
    if (fila === undefined) {
      throw ErrorNegocio.notFound('Perfil no encontrado');
    }
    if (!fila.activo || !esAutoAsignable(fila.nombre_perfil)) {
      throw ErrorNegocio.forbidden(`El perfil "${fila.nombre_perfil}" no es auto-asignable`);
    }

    const asignar = requireQuery('AsignarPerfilPorId');
    const asignado = await this.db.query(
      asignar.sql,
      bind(asignar, { usuarioId: this.userContext.usuarioId, perfilId: input.profileId }),
    );

    if (asignado.rowCount === 1) {
      await notifyInvalidation({ kind: 'user-tokens', userId: this.userContext.usuarioId });
    }
    return { profiles: await this.listarMisPerfiles() };
  }

  /** `DEACTIVATE_MY_PROFILE`: el usuario desactiva un perfil auto-asignable. */
  async desactivarMiPerfil(input: MiPerfilInput): Promise<MisPerfilesData> {
    const query = requireQuery('ObtenerPerfilAsignable');
    const result = await this.db.query<PerfilAsignableRow>(
      query.sql,
      bind(query, { profileId: input.profileId }),
    );
    const fila = result.rows[0];
    if (fila === undefined) {
      throw ErrorNegocio.notFound('Perfil no encontrado');
    }
    if (!esAutoAsignable(fila.nombre_perfil)) {
      throw ErrorNegocio.forbidden(`El perfil "${fila.nombre_perfil}" no es auto-asignable`);
    }

    const actuales = await this.listarMisPerfiles();
    if (actuales.some((p) => p.id === input.profileId) && actuales.length === 1) {
      throw ErrorNegocio.conflict('La cuenta no puede quedarse sin perfiles');
    }

    const eliminar = requireQuery('EliminarPerfilUsuario');
    const eliminado = await this.db.query(
      eliminar.sql,
      bind(eliminar, { usuarioId: this.userContext.usuarioId, perfilId: input.profileId }),
    );

    if (eliminado.rowCount === 1) {
      await notifyInvalidation({ kind: 'user-tokens', userId: this.userContext.usuarioId });
    }
    return { profiles: await this.listarMisPerfiles() };
  }

  /** Perfiles del usuario autenticado (para la auto-asignación). */
  private async listarMisPerfiles(): Promise<PerfilAsignado[]> {
    const query = requireQuery('ObtenerPerfiles');
    const result = await this.db.query<PerfilRow>(
      query.sql,
      bind(query, { usuarioId: this.userContext.usuarioId }),
    );
    return result.rows.map((fila) => ({ id: fila.id, name: fila.nombre_perfil }));
  }

  /** Perfil mínimo o `404` si no existe. */
  private async obtenerBasico(client: Consultador, profileId: number): Promise<PerfilBasico> {
    const fila = await this.obtenerPorId(client, profileId);
    return { id: fila.id, name: fila.nombre_perfil, description: fila.descripcion };
  }

  /** Acción activa del catálogo o `404` si no existe o está inactiva. */
  private async obtenerAccionActiva(action: string): Promise<AccionRow> {
    const query = requireQuery('BuscarAccion');
    const result = await this.db.query<AccionRow>(query.sql, bind(query, { action }));
    const fila = result.rows[0];
    if (fila === undefined || !fila.activo) {
      throw ErrorNegocio.notFound(`Acción no encontrada: "${action}"`);
    }
    return fila;
  }

  /** `404` si el perfil no existe. */
  private async obtenerPorId(client: Consultador, profileId: number): Promise<PerfilAdminRow> {
    const query = requireQuery('ObtenerPerfilPorId');
    const result = await client.query<PerfilAdminRow>(query.sql, bind(query, { profileId }));
    const fila = result.rows[0];
    if (fila === undefined) {
      throw ErrorNegocio.notFound('Perfil no encontrado');
    }
    return fila;
  }

  /** `409` si ya existe un perfil con ese nombre (sin distinguir mayúsculas). */
  private async exigirNombreLibre(client: Consultador, nombre: string): Promise<void> {
    const query = requireQuery('ObtenerPerfilPorNombre');
    const existente = await client.query<IdRow>(query.sql, bind(query, { nombrePerfil: nombre }));
    if (existente.rowCount !== 0) {
      throw ErrorNegocio.conflict(`Ya existe un perfil con el nombre "${nombre}"`);
    }
  }
}

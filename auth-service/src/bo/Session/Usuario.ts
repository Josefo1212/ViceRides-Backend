import { createHash } from 'node:crypto';
import type { QueryResult, QueryResultRow } from 'pg';
import type { Database } from '../../database/Database.js';
import type { LoginInput } from '../../dtos/login.dto.js';
import type { RegisterInput } from '../../dtos/registro.dto.js';
import { ErrorNegocio } from '../../errors/ErrorNegocio.js';
import { audit } from '../../lib/audit.js';
import type { PasswordService } from '../../services/PasswordService.js';
import { bind, type QueryCatalog, type QueryDefinition } from './loader.js';
import { estaBloqueado, siguienteFallo, type LockoutPolicy } from './lockout.js';
import type { RequestMeta } from './Sesion.js';

/** Perfil que recibe todo usuario nuevo (FR-007). */
const PERFIL_POR_DEFECTO = 'Pasajero';

/** Dependencias del BO `Usuario` (inyectadas por el cableado). */
export interface UsuarioDeps {
  readonly password: PasswordService;
  readonly lockout: LockoutPolicy;
  readonly queries: QueryCatalog;
}

/** Identidad autenticada que devuelve la verificación de credenciales. */
export interface AuthenticatedIdentity {
  readonly usuarioId: string;
  readonly email: string;
  readonly perfiles: { readonly id: number; readonly name: string }[];
}

/** Contexto del usuario para `GetUserContext` (007), ya en inglés (Art. 4.4). */
export interface ContextoUsuario {
  readonly userId: string;
  readonly email: string;
  readonly ciudadId: number;
  readonly ciudad: string;
  readonly entidadFederal: string;
  readonly active: boolean;
  readonly personaId: string;
  readonly fullName: string;
  readonly perfiles: { readonly id: number; readonly name: string }[];
}

/** Identidad resuelta en lote para `GetPersonasContext` (012), en inglés (Art. 4.4). */
export interface PersonaContexto {
  readonly found: boolean;
  readonly personaId: string;
  readonly userId: string;
  readonly email: string;
  readonly fullName: string;
  readonly active: boolean;
  /** Ciudad de `persona.ciudad_id`, para el dispatch por cercanía (014). */
  readonly ciudadId: number;
}

/** Resultado del alta de usuario. */
export interface RegisterResult {
  readonly userId: string;
  readonly email: string;
  readonly username: string;
  readonly profiles: { readonly id: number; readonly name: string }[];
}

interface CredencialRow extends QueryResultRow {
  id: string;
  password_hash: string;
  activo: boolean;
  intentos_fallidos: number;
  bloqueado_hasta: Date | null;
  email: string;
}

interface IdRow extends QueryResultRow {
  id: string;
}

interface PerfilRow extends QueryResultRow {
  id: number;
  nombre_perfil: string;
}

interface ContextoRow extends QueryResultRow {
  id: string;
  activo: boolean;
  email: string;
  ciudad_id: number;
  ciudad: string;
  entidad_federal: string;
  persona_id: string;
  nombre_completo: string;
}

interface PersonaContextoRow extends QueryResultRow {
  persona_id: string;
  usuario_id: string | null;
  activo: boolean;
  email: string;
  nombre_completo: string;
  ciudad_id: number;
}

interface PerfilIdRow extends QueryResultRow {
  perfil_id: number;
}

/** Obtiene la definición de una consulta del catálogo o falla si falta. */
const requireQuery = (catalog: QueryCatalog, name: string): QueryDefinition => {
  const definition = catalog[name];
  if (definition === undefined) {
    throw new Error(`Consulta "${name}" ausente del catálogo de Session`);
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

/** Traduce los errores de PostgreSQL a errores de negocio (FR-004, FR-005). */
const mapDbError = (error: unknown): unknown => {
  if (error instanceof ErrorNegocio) return error;
  const code = (error as { code?: string }).code;
  if (code === '23505') return ErrorNegocio.duplicate('La cuenta ya existe');
  if (code === '23503') return ErrorNegocio.validation('La ciudad indicada no existe');
  return error;
};

/**
 * SHA-256 hex del identificador de login (64 caracteres). En la auditoría nunca
 * se guarda el email/username en claro (FR-005, Q2); solo este hash.
 */
const hashIdentificador = (identifier: string): string =>
  createHash('sha256').update(identifier.trim().toLowerCase()).digest('hex');

/**
 * BO del subsistema Session: alta de usuarios y verificación de credenciales.
 * Traduce el contrato HTTP (inglés) a las columnas de la BD (español, Art. 4.4)
 * y mantiene `updated_at` por aplicación, sin triggers (FR-013).
 */
export class Usuario {
  private readonly db: Database;
  private readonly deps: UsuarioDeps;

  constructor(db: Database, deps: UsuarioDeps) {
    this.db = db;
    this.deps = deps;
  }

  /** Alta atómica de persona + usuario + perfil por defecto (FR-001, FR-007). */
  async registrar(input: RegisterInput, meta: RequestMeta): Promise<RegisterResult> {
    const passwordHash = await this.deps.password.hash(input.password);
    const insertarPersona = requireQuery(this.deps.queries, 'InsertarPersona');
    const insertarUsuario = requireQuery(this.deps.queries, 'InsertarUsuario');
    const asignarPerfil = requireQuery(this.deps.queries, 'AsignarPerfilPorNombre');

    try {
      const resultado = await this.db.transaction(async (client) => {
        const persona = await client.query<IdRow>(
          insertarPersona.sql,
          bind(insertarPersona, {
            cedula: input.idCard,
            nombres: input.firstName,
            apellidos: input.lastName,
            email: input.email,
            telefono: input.phone,
            fechaNacimiento: input.birthDate ?? null,
            ciudadId: input.cityId,
          }),
        );
        const personaId = firstRow(persona).id;

        const usuario = await client.query<IdRow>(
          insertarUsuario.sql,
          bind(insertarUsuario, {
            personaId,
            username: input.username,
            passwordHash,
          }),
        );
        const usuarioId = firstRow(usuario).id;

        const perfil = await client.query<PerfilIdRow>(
          asignarPerfil.sql,
          bind(asignarPerfil, { usuarioId, nombrePerfil: PERFIL_POR_DEFECTO }),
        );
        if (perfil.rowCount === 0) {
          throw new ErrorNegocio('INTERNAL_ERROR', 'Perfil por defecto no configurado', {
            expose: false,
          });
        }

        return {
          userId: usuarioId,
          email: input.email,
          username: input.username,
          profiles: [{ id: firstRow(perfil).perfil_id, name: PERFIL_POR_DEFECTO }],
        };
      });

      // Auditoría post-transacción (FR-002): el alta ya está confirmada.
      audit({
        event: 'AUTH_REGISTER',
        outcome: 'success',
        requestId: meta.requestId,
        userId: resultado.userId,
        ip: meta.ip,
      });
      return resultado;
    } catch (error) {
      throw mapDbError(error);
    }
  }

  /**
   * Verifica credenciales con argon2id y aplica la política de bloqueo
   * (FR-008…FR-011). El `POST /login` que la expone llega en la spec 003.
   */
  async verificarCredenciales(
    input: LoginInput,
    meta: RequestMeta,
  ): Promise<AuthenticatedIdentity> {
    const buscar = requireQuery(this.deps.queries, 'BuscarCredenciales');
    const found = await this.db.query<CredencialRow>(
      buscar.sql,
      bind(buscar, { identifier: input.identifier }),
    );
    const row = found.rows[0];
    if (row === undefined) {
      // Tiempo constante: se verifica contra el hash señuelo (FR-009).
      await this.deps.password.verifyDummy(input.password);
      audit({
        event: 'AUTH_LOGIN_FAILED',
        outcome: 'failure',
        requestId: meta.requestId,
        identifierHash: hashIdentificador(input.identifier),
        ip: meta.ip,
      });
      throw ErrorNegocio.invalidCredentials();
    }

    const ahora = new Date();
    const estado = {
      intentosFallidos: row.intentos_fallidos,
      bloqueadoHasta: row.bloqueado_hasta,
    };
    if (estaBloqueado(estado, ahora)) {
      audit({
        event: 'AUTH_ACCOUNT_LOCKED',
        outcome: 'failure',
        requestId: meta.requestId,
        userId: row.id,
        ip: meta.ip,
      });
      throw ErrorNegocio.accountLocked();
    }

    const coincide = await this.deps.password.verify(row.password_hash, input.password);
    if (!coincide) {
      const siguiente = siguienteFallo(estado, this.deps.lockout, ahora);
      const registrar = requireQuery(this.deps.queries, 'RegistrarIntentoFallido');
      await this.db.query(
        registrar.sql,
        bind(registrar, {
          usuarioId: row.id,
          intentosFallidos: siguiente.intentosFallidos,
          bloqueadoHasta: siguiente.bloqueadoHasta,
        }),
      );
      audit({
        event: 'AUTH_LOGIN_FAILED',
        outcome: 'failure',
        requestId: meta.requestId,
        userId: row.id,
        identifierHash: hashIdentificador(input.identifier),
        ip: meta.ip,
      });
      if (siguiente.bloqueadoHasta !== null) {
        audit({
          event: 'AUTH_LOCKOUT_APPLIED',
          outcome: 'failure',
          requestId: meta.requestId,
          userId: row.id,
          ip: meta.ip,
        });
      }
      throw ErrorNegocio.invalidCredentials();
    }

    if (!row.activo) {
      audit({
        event: 'AUTH_ACCOUNT_DISABLED',
        outcome: 'failure',
        requestId: meta.requestId,
        userId: row.id,
        ip: meta.ip,
      });
      throw ErrorNegocio.accountDisabled();
    }

    const reiniciar = requireQuery(this.deps.queries, 'ReiniciarIntentos');
    await this.db.query(reiniciar.sql, bind(reiniciar, { usuarioId: row.id }));

    const obtenerPerfiles = requireQuery(this.deps.queries, 'ObtenerPerfiles');
    const perfiles = await this.db.query<PerfilRow>(
      obtenerPerfiles.sql,
      bind(obtenerPerfiles, { usuarioId: row.id }),
    );

    return {
      usuarioId: row.id,
      email: row.email,
      perfiles: perfiles.rows.map((perfil) => ({ id: perfil.id, name: perfil.nombre_perfil })),
    };
  }

  /**
   * Contexto del usuario para el contrato gRPC `GetUserContext` (007): identidad,
   * geografía, estado y perfiles, traducidos a inglés `camelCase` (Art. 4.4).
   * Devuelve `undefined` si el usuario no existe; solo lectura (Art. 5.3).
   */
  async obtenerContexto(userId: string): Promise<ContextoUsuario | undefined> {
    const contexto = requireQuery(this.deps.queries, 'ObtenerContextoUsuario');
    const encontrado = await this.db.query<ContextoRow>(
      contexto.sql,
      bind(contexto, { usuarioId: userId }),
    );
    const row = encontrado.rows[0];
    if (row === undefined) return undefined;

    const obtenerPerfiles = requireQuery(this.deps.queries, 'ObtenerPerfiles');
    const perfiles = await this.db.query<PerfilRow>(
      obtenerPerfiles.sql,
      bind(obtenerPerfiles, { usuarioId: userId }),
    );

    return {
      userId: row.id,
      email: row.email,
      ciudadId: row.ciudad_id,
      ciudad: row.ciudad,
      entidadFederal: row.entidad_federal,
      active: row.activo,
      personaId: row.persona_id,
      fullName: row.nombre_completo,
      perfiles: perfiles.rows.map((perfil) => ({ id: perfil.id, name: perfil.nombre_perfil })),
    };
  }

  /**
   * Identidad de varias personas para el contrato gRPC `GetPersonasContext`
   * (012): una sola consulta `= ANY($1::uuid[])`, sin N+1 (Art. 5.3). Devuelve
   * una entrada por `personaId` solicitado (sin duplicados, en orden) y marca
   * `found = false` para los ausentes. Entrada vacía → `[]` sin tocar la BD.
   * La ciudad (`ciudadId`, 014) viaja en el mismo lote para el dispatch por
   * cercanía; ausentes → `0`.
   */
  async obtenerContextos(personaIds: string[]): Promise<PersonaContexto[]> {
    const unicos = [...new Set(personaIds)];
    if (unicos.length === 0) return [];

    const consulta = requireQuery(this.deps.queries, 'ObtenerContextosPersonas');
    const encontrados = await this.db.query<PersonaContextoRow>(
      consulta.sql,
      bind(consulta, { personaIds: unicos }),
    );
    const porId = new Map(encontrados.rows.map((row) => [row.persona_id, row]));

    return unicos.map((personaId) => {
      const row = porId.get(personaId);
      if (row === undefined) {
        return {
          found: false,
          personaId,
          userId: '',
          email: '',
          fullName: '',
          active: false,
          ciudadId: 0,
        };
      }
      return {
        found: true,
        personaId: row.persona_id,
        userId: row.usuario_id ?? '',
        email: row.email,
        fullName: row.nombre_completo,
        active: row.activo,
        ciudadId: row.ciudad_id ?? 0,
      };
    });
  }
}

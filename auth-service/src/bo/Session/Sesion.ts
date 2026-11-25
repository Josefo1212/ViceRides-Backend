import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { PoolClient, QueryResult, QueryResultRow } from 'pg';
import type { Database } from '../../database/Database.js';
import { ErrorNegocio } from '../../errors/ErrorNegocio.js';
import { audit } from '../../lib/audit.js';
import type { JwtService } from '../../services/JwtService.js';
import type { AuthenticatedIdentity } from './Usuario.js';
import { bind, type QueryCatalog, type QueryDefinition } from './loader.js';

/** Metadatos planos de la petición (nunca el `request` de Fastify, Art. 5.3). */
export interface RequestMeta {
  readonly ip?: string;
  readonly userAgent?: string;
  /** `x-request-id` correlacionable (Art. 7.3). */
  readonly requestId: string;
}

/** Datos públicos del usuario que viajan en la respuesta de sesión. */
export interface SesionUsuario {
  readonly id: string;
  readonly email: string;
  readonly username: string;
  readonly profiles: { readonly id: number; readonly name: string }[];
}

/** Sesión emitida: refresh opaco (solo para la cookie) + access token. */
export interface SesionEmitida {
  readonly refreshToken: string;
  readonly accessToken: string;
  readonly expiresIn: number;
  readonly user: SesionUsuario;
}

/** Dependencias del BO `Sesion` (inyectadas por el cableado). */
export interface SesionDeps {
  readonly jwt: JwtService;
  readonly queries: QueryCatalog;
  readonly refreshTtlMs: number;
}

interface RefreshRow extends QueryResultRow {
  id: string;
  usuario_id: string;
  familia_id: string;
  expira_en: Date;
  revocado_en: Date | null;
}

interface UsuarioSesionRow extends QueryResultRow {
  id: string;
  username: string;
  activo: boolean;
  email: string;
}

interface PerfilRow extends QueryResultRow {
  id: number;
  nombre_perfil: string;
}

interface IdRow extends QueryResultRow {
  id: string;
}

/** Resultado de la rotación dentro de la transacción (distingue reutilización). */
type ResultadoRotacion =
  | { readonly kind: 'reuse'; readonly usuarioId: string }
  | {
      readonly kind: 'ok';
      readonly usuario: UsuarioSesionRow;
      readonly perfiles: { id: number; name: string }[];
    };

/** Longitudes de columna para truncar metadatos de la petición. */
const MAX_IP = 45;
const MAX_USER_AGENT = 255;

/** Token opaco aleatorio (nunca se persiste en claro, FR-004). */
const nuevoRefreshToken = (): string => randomBytes(32).toString('base64url');

/** Hash SHA-256 hex del refresh (`refresh_token.token_hash`, char(64)). */
const hashToken = (token: string): string => createHash('sha256').update(token).digest('hex');

const truncar = (value: string | undefined, max: number): string | null =>
  value === undefined ? null : value.slice(0, max);

const requireQuery = (catalog: QueryCatalog, name: string): QueryDefinition => {
  const definition = catalog[name];
  if (definition === undefined) {
    throw new Error(`Consulta "${name}" ausente del catálogo de Session`);
  }
  return definition;
};

const firstRow = <T extends QueryResultRow>(result: QueryResult<T>): T => {
  const row = result.rows[0];
  if (row === undefined) {
    throw new Error('La consulta no devolvió ninguna fila');
  }
  return row;
};

/**
 * BO del subsistema Session: ciclo de vida del refresh token. `iniciar` (login),
 * `rotar` (refresh con detección de reutilización) y `cerrar` (logout). El token
 * opaco se guarda solo como hash SHA-256; la rotación es transaccional con
 * bloqueo de fila (FR-005…FR-009). Nunca registra tokens ni hashes (FR-015).
 */
export class Sesion {
  private readonly db: Database;
  private readonly deps: SesionDeps;

  constructor(db: Database, deps: SesionDeps) {
    this.db = db;
    this.deps = deps;
  }

  /** Login: crea una familia nueva y emite access + refresh (FR-001, FR-005). */
  async iniciar(identidad: AuthenticatedIdentity, meta: RequestMeta): Promise<SesionEmitida> {
    const refreshToken = nuevoRefreshToken();
    const insertar = requireQuery(this.deps.queries, 'InsertarRefreshToken');
    const obtenerUsuario = requireQuery(this.deps.queries, 'ObtenerUsuarioSesion');
    const expiraEn = new Date(Date.now() + this.deps.refreshTtlMs);

    const emitida = await this.db.transaction(async (client) => {
      await client.query(
        insertar.sql,
        bind(insertar, {
          usuarioId: identidad.usuarioId,
          familiaId: randomUUID(),
          tokenHash: hashToken(refreshToken),
          expiraEn,
          ip: truncar(meta.ip, MAX_IP),
          userAgent: truncar(meta.userAgent, MAX_USER_AGENT),
        }),
      );

      const usuario = firstRow(
        await client.query<UsuarioSesionRow>(
          obtenerUsuario.sql,
          bind(obtenerUsuario, { usuarioId: identidad.usuarioId }),
        ),
      );
      return this.emitir(usuario, identidad.perfiles, refreshToken);
    });

    // Auditoría post-transacción (FR-002): la sesión ya está emitida.
    audit({
      event: 'AUTH_LOGIN',
      outcome: 'success',
      requestId: meta.requestId,
      userId: identidad.usuarioId,
      ip: meta.ip,
    });
    return emitida;
  }

  /**
   * Refresh: rota el token presentado dentro de una transacción. Si estaba
   * revocado (reutilización) o el usuario está inactivo, revoca **toda** la
   * familia; en cualquier caso inválido lanza `AUTH_REFRESH_INVALID` tras
   * confirmar la revocación (FR-006…FR-008).
   */
  async rotar(refreshToken: string, meta: RequestMeta): Promise<SesionEmitida> {
    const buscar = requireQuery(this.deps.queries, 'BuscarRefreshTokenBloqueando');
    const insertar = requireQuery(this.deps.queries, 'InsertarRefreshToken');
    const revocar = requireQuery(this.deps.queries, 'RevocarRefreshToken');
    const revocarFamilia = requireQuery(this.deps.queries, 'RevocarFamilia');
    const obtenerUsuario = requireQuery(this.deps.queries, 'ObtenerUsuarioSesion');
    const obtenerPerfiles = requireQuery(this.deps.queries, 'ObtenerPerfiles');

    const nuevo = nuevoRefreshToken();
    const expiraEn = new Date(Date.now() + this.deps.refreshTtlMs);

    const resultado = await this.db.transaction(
      async (client): Promise<ResultadoRotacion | undefined> => {
        const fila = (
          await client.query<RefreshRow>(
            buscar.sql,
            bind(buscar, { tokenHash: hashToken(refreshToken) }),
          )
        ).rows[0];

        if (fila === undefined) return undefined;
        if (fila.revocado_en !== null) {
          await this.revocarFamiliaDe(client, revocarFamilia, fila.familia_id);
          return { kind: 'reuse', usuarioId: fila.usuario_id };
        }
        if (fila.expira_en.getTime() <= Date.now()) return undefined;

        const usuario = (
          await client.query<UsuarioSesionRow>(
            obtenerUsuario.sql,
            bind(obtenerUsuario, { usuarioId: fila.usuario_id }),
          )
        ).rows[0];
        if (usuario === undefined || !usuario.activo) {
          await this.revocarFamiliaDe(client, revocarFamilia, fila.familia_id);
          return undefined;
        }

        const nueva = firstRow(
          await client.query<IdRow>(
            insertar.sql,
            bind(insertar, {
              usuarioId: usuario.id,
              familiaId: fila.familia_id,
              tokenHash: hashToken(nuevo),
              expiraEn,
              ip: truncar(meta.ip, MAX_IP),
              userAgent: truncar(meta.userAgent, MAX_USER_AGENT),
            }),
          ),
        );
        await client.query(revocar.sql, bind(revocar, { id: fila.id, reemplazadoPor: nueva.id }));

        const perfiles = (
          await client.query<PerfilRow>(
            obtenerPerfiles.sql,
            bind(obtenerPerfiles, { usuarioId: usuario.id }),
          )
        ).rows.map((perfil) => ({ id: perfil.id, name: perfil.nombre_perfil }));

        return { kind: 'ok', usuario, perfiles };
      },
    );

    if (resultado === undefined) throw ErrorNegocio.refreshInvalid();
    if (resultado.kind === 'reuse') {
      // Reutilización de un refresh ya revocado: la familia queda revocada.
      audit({
        event: 'AUTH_REFRESH_REUSE',
        outcome: 'failure',
        requestId: meta.requestId,
        userId: resultado.usuarioId,
        ip: meta.ip,
      });
      throw ErrorNegocio.refreshInvalid();
    }

    audit({
      event: 'AUTH_REFRESH',
      outcome: 'success',
      requestId: meta.requestId,
      userId: resultado.usuario.id,
      ip: meta.ip,
    });
    return this.emitir(resultado.usuario, resultado.perfiles, nuevo);
  }

  /** Logout: revoca la familia del refresh presentado. Idempotente (FR-009). */
  async cerrar(refreshToken: string | undefined, meta: RequestMeta): Promise<void> {
    if (refreshToken === undefined) return;

    const buscar = requireQuery(this.deps.queries, 'BuscarRefreshToken');
    const revocarFamilia = requireQuery(this.deps.queries, 'RevocarFamilia');
    const fila = (
      await this.db.query<RefreshRow>(
        buscar.sql,
        bind(buscar, { tokenHash: hashToken(refreshToken) }),
      )
    ).rows[0];
    if (fila === undefined) return;

    await this.db.query(revocarFamilia.sql, bind(revocarFamilia, { familiaId: fila.familia_id }));

    audit({
      event: 'AUTH_LOGOUT',
      outcome: 'success',
      requestId: meta.requestId,
      userId: fila.usuario_id,
      ip: meta.ip,
    });
  }

  /** Firma el access token y arma la respuesta de sesión (FR-002, FR-003). */
  private async emitir(
    usuario: UsuarioSesionRow,
    perfiles: { id: number; name: string }[],
    refreshToken: string,
  ): Promise<SesionEmitida> {
    const { token, expiresIn } = await this.deps.jwt.signAccess({
      usuarioId: usuario.id,
      email: usuario.email,
      perfiles: perfiles.map((perfil) => perfil.id),
    });
    return {
      refreshToken,
      accessToken: token,
      expiresIn,
      user: {
        id: usuario.id,
        email: usuario.email,
        username: usuario.username,
        profiles: perfiles,
      },
    };
  }

  private async revocarFamiliaDe(
    client: PoolClient,
    definition: QueryDefinition,
    familiaId: string,
  ): Promise<void> {
    await client.query(definition.sql, bind(definition, { familiaId }));
  }
}

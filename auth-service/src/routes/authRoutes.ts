import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { bind, requireQuery, type QueryCatalog } from '../bo/Session/loader.js';
import type { LockoutPolicy } from '../bo/Session/lockout.js';
import { Sesion, type RequestMeta, type SesionEmitida } from '../bo/Session/Sesion.js';
import { Usuario } from '../bo/Session/Usuario.js';
import type { Database } from '../database/Database.js';
import { loginSchema } from '../dtos/login.dto.js';
import { createRegisterSchema } from '../dtos/registro.dto.js';
import { ErrorNegocio } from '../errors/ErrorNegocio.js';
import type { CacheClient } from '../grpc/CacheClient.js';
import type { Logger } from '../lib/logger.js';
import type { JwtService } from '../services/JwtService.js';
import type { PasswordService } from '../services/PasswordService.js';

/** Opciones de la cookie del refresh (fijadas por el prefijo del gateway). */
export interface CookieSettings {
  readonly name: string;
  readonly path: string;
  readonly secure: boolean;
}

export interface AuthRoutesOptions {
  readonly db: Database;
  readonly password: PasswordService;
  readonly lockout: LockoutPolicy;
  readonly queries: QueryCatalog;
  readonly passwordMinLength: number;
  readonly jwt: JwtService;
  readonly cache: CacheClient;
  readonly logger: Logger;
  readonly cookie: CookieSettings;
  readonly refreshTtlMs: number;
  /** `max-age` del `Cache-Control` del JWKS en segundos (FR-011). */
  readonly jwksMaxAgeSeconds: number;
}

const BEARER = /^Bearer\s+(.+)$/i;

/** Cuerpo de éxito de sesión: nunca incluye el refresh (va en la cookie). */
const sesionBody = (emitida: SesionEmitida) => ({
  accessToken: emitida.accessToken,
  tokenType: 'Bearer',
  expiresIn: emitida.expiresIn,
  user: emitida.user,
});

/** Metadatos planos de la petición para la auditoría (nunca el `request`, Art. 5.3). */
const metaDe = (request: FastifyRequest): RequestMeta => ({
  ip: request.ip,
  userAgent: request.headers['user-agent'],
  requestId: request.id,
});

/**
 * Rutas explícitas de sesión de `auth-service` (Art. 4.2).
 *
 * `002` expone `POST /register`; `003` agrega `POST /login`, `POST /refresh`,
 * `POST /logout` y `GET /.well-known/jwks.json`. Las reglas de negocio viven en
 * los BO `Usuario`/`Sesion`; aquí solo se compone HTTP (Art. 5.3).
 */
export const authRoutes = async (
  app: FastifyInstance,
  options: AuthRoutesOptions,
): Promise<void> => {
  const usuario = new Usuario(options.db, {
    password: options.password,
    lockout: options.lockout,
    queries: options.queries,
  });
  const sesion = new Sesion(options.db, {
    jwt: options.jwt,
    queries: options.queries,
    refreshTtlMs: options.refreshTtlMs,
  });
  const registerSchema = createRegisterSchema(options.passwordMinLength);
  const refreshMaxAge = Math.floor(options.refreshTtlMs / 1000);

  const setRefreshCookie = (reply: FastifyReply, token: string): void => {
    void reply.setCookie(options.cookie.name, token, {
      httpOnly: true,
      secure: options.cookie.secure,
      sameSite: 'lax',
      path: options.cookie.path,
      maxAge: refreshMaxAge,
    });
  };

  // Revoca el `jti` del access token vigente notificando a `cache-service`
  // (best-effort): un token ausente, inválido o expirado, o un cache caído,
  // simplemente no rompen el `logout` (FR-006). El fallo se registra sin el
  // token ni la credencial interna.
  const revocarAccess = async (request: FastifyRequest): Promise<void> => {
    const header = request.headers.authorization;
    if (typeof header !== 'string') return;
    const token = BEARER.exec(header)?.[1];
    if (token === undefined) return;
    try {
      const claims = await options.jwt.verifyAccess(token);
      await options.cache.revokeToken({ jti: claims.jti, expiresAt: claims.exp });
    } catch (error) {
      options.logger.warn(
        { err: error, requestId: request.id },
        'no se pudo notificar la revocación del access token',
      );
    }
  };

  app.post('/register', async (request, reply) => {
    const parsed = registerSchema.safeParse(request.body);
    if (!parsed.success) {
      const detalle = parsed.error.issues
        .map((issue) => `${issue.path.join('.') || 'cuerpo'}: ${issue.message}`)
        .join('; ');
      throw ErrorNegocio.validation(detalle);
    }
    const data = await usuario.registrar(parsed.data, metaDe(request));
    return reply.code(201).send({ ok: true, data });
  });

  app.post('/login', async (request, reply) => {
    const parsed = loginSchema.safeParse(request.body);
    if (!parsed.success) {
      const detalle = parsed.error.issues
        .map((issue) => `${issue.path.join('.') || 'cuerpo'}: ${issue.message}`)
        .join('; ');
      throw ErrorNegocio.validation(detalle);
    }
    const identidad = await usuario.verificarCredenciales(parsed.data, metaDe(request));
    const emitida = await sesion.iniciar(identidad, metaDe(request));
    setRefreshCookie(reply, emitida.refreshToken);
    return reply.code(200).send({ ok: true, data: sesionBody(emitida) });
  });

  app.post('/refresh', async (request, reply) => {
    const token = request.cookies[options.cookie.name];
    if (typeof token !== 'string' || token.length === 0) {
      throw ErrorNegocio.refreshInvalid();
    }
    const emitida = await sesion.rotar(token, metaDe(request));
    setRefreshCookie(reply, emitida.refreshToken);
    return reply.code(200).send({ ok: true, data: sesionBody(emitida) });
  });

  app.post('/logout', async (request, reply) => {
    await revocarAccess(request);
    const token = request.cookies[options.cookie.name];
    await sesion.cerrar(typeof token === 'string' ? token : undefined, metaDe(request));
    void reply.clearCookie(options.cookie.name, { path: options.cookie.path });
    return reply.code(200).send({ ok: true, data: { loggedOut: true } });
  });

  app.get('/cities', async (request) => {
    const rawState = (request.query as { state?: unknown }).state;
    const state = typeof rawState === 'string' && rawState.trim().length > 0 ? rawState.trim() : 'Zulia';
    const listarCiudades = requireQuery(options.queries, 'ListarCiudadesPorEstado');
    const rows = await options.db.query<{ id: number; name: string; state_id: number; state_name: string }>(
      listarCiudades.sql,
      bind(listarCiudades, { entidadFederal: state }),
    );
    return {
      ok: true,
      data: rows.rows.map((row) => ({
        id: row.id,
        name: row.name,
        stateId: row.state_id,
        stateName: row.state_name,
      })),
    };
  });

  app.get('/.well-known/jwks.json', async (_request, reply) => {
    // Los consumidores pueden cachear el JWKS; el documento no cambia (FR-011).
    void reply.header('Cache-Control', `public, max-age=${options.jwksMaxAgeSeconds}`);
    return options.jwt.jwks();
  });
};

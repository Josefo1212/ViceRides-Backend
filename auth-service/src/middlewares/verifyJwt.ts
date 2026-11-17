import type { preHandlerHookHandler } from 'fastify';
import { ErrorNegocio } from '../errors/ErrorNegocio.js';
import type { RevokedTokensSet } from '../security/RevokedTokensSet.js';
import type { JwtService } from '../services/JwtService.js';

/** `Authorization: Bearer <token>` (case-insensitive). */
const BEARER = /^Bearer\s+(.+)$/i;

export interface VerifyJwtDeps {
  readonly jwt: JwtService;
  readonly revoked: RevokedTokensSet;
}

/**
 * Verifica el access token **localmente** (clave pública, sin BD) y rechaza el
 * `jti` revocado; fija `request.userContext` (FR-005). Cualquier fallo es
 * `401 AUTH_TOKEN_INVALID`: ausente, mal formado, expirado o revocado. Nunca
 * registra el token (FR-013).
 */
export const createVerifyJwt =
  (deps: VerifyJwtDeps): preHandlerHookHandler =>
  async (request) => {
    const header = request.headers.authorization;
    const token = typeof header === 'string' ? BEARER.exec(header)?.[1] : undefined;
    if (token === undefined) throw ErrorNegocio.tokenInvalid();

    let claims;
    try {
      claims = await deps.jwt.verifyAccess(token);
    } catch {
      throw ErrorNegocio.tokenInvalid();
    }
    if (deps.revoked.has(claims.jti)) throw ErrorNegocio.tokenInvalid();

    request.userContext = {
      usuarioId: claims.sub,
      email: claims.email,
      perfiles: claims.perfiles,
      requestId: request.id,
    };
  };

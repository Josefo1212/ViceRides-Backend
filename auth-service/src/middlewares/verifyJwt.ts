import type { preHandlerHookHandler } from 'fastify';
import { ErrorNegocio } from '../errors/ErrorNegocio.js';
import type { JwtService } from '../services/JwtService.js';

/** `Authorization: Bearer <token>` (case-insensitive). */
const BEARER = /^Bearer\s+(.+)$/i;

export interface VerifyJwtDeps {
  readonly jwt: JwtService;
}

/**
 * Verifica el access token **localmente** (clave pública propia, sin BD) y fija
 * `request.userContext` y `request.accessClaims = { jti, iat }` (FR-004). Ya **no**
 * comprueba revocaciones: ese estado vive en `cache-service`. Cualquier fallo es
 * `401 AUTH_TOKEN_INVALID`: ausente, mal formado o expirado. Nunca registra el
 * token.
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

    request.userContext = {
      usuarioId: claims.sub,
      email: claims.email,
      perfiles: claims.perfiles,
      requestId: request.id,
    };
    request.accessClaims = { jti: claims.jti, iat: claims.iat };
  };

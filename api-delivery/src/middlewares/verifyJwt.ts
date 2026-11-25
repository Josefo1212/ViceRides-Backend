import type { preHandlerHookHandler } from 'fastify';
import { ErrorNegocio } from '../errors/ErrorNegocio.js';
import type { JwtVerifier } from '../services/JwtVerifier.js';

/** `Authorization: Bearer <token>` (case-insensitive). */
const BEARER = /^Bearer\s+(.+)$/i;

export interface VerifyJwtDeps {
  readonly jwtVerifier: JwtVerifier;
}

/**
 * Verifica el access token **localmente** (firma con el JWKS de `auth-service`,
 * Art. 3.2) y fija `request.userContext` y `request.accessClaims = { jti, iat }`
 * (FR-009). No comprueba revocaciones: ese estado lo decide `cache-service` en
 * `authRbac`. Cualquier fallo es `401 AUTH_TOKEN_INVALID`: ausente, mal formado,
 * expirado o con `kid` desconocido. Nunca registra el token.
 */
export const createVerifyJwt =
  (deps: VerifyJwtDeps): preHandlerHookHandler =>
  async (request) => {
    const header = request.headers.authorization;
    const token = typeof header === 'string' ? BEARER.exec(header)?.[1] : undefined;
    if (token === undefined) throw ErrorNegocio.tokenInvalid();

    let claims;
    try {
      claims = await deps.jwtVerifier.verify(token);
    } catch {
      throw ErrorNegocio.tokenInvalid();
    }

    request.userContext = {
      usuarioId: claims.sub,
      email: claims.email,
      perfiles: [...claims.perfiles],
      requestId: request.id,
    };
    request.accessClaims = { jti: claims.jti, iat: claims.iat };
  };

/**
 * Contexto del usuario autenticado que recibe cada BO (Art. 4.5). Nunca
 * contiene el token ni el `request` de Fastify. `email` viene del claim del JWT
 * (la resolución de identidad por gRPC queda lista para `021`, Q5).
 */
export interface UserContext {
  readonly usuarioId: string;
  readonly email: string;
  readonly perfiles: number[];
  readonly requestId: string;
}

/** Claims mínimos que el pipeline necesita para autorizar en `cache-service`. */
export interface AccessClaims {
  readonly jti: string;
  readonly iat: number;
}

/** Claims del access token verificado que devuelve el `JwtVerifier`. */
export interface TokenClaims {
  readonly sub: string;
  readonly email: string;
  readonly perfiles: number[];
  readonly jti: string;
  readonly iat: number;
  readonly exp: number;
  readonly iss: string;
  readonly aud: string;
}

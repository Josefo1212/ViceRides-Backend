/**
 * Contexto del usuario autenticado que recibe cada BO (Art. 4.5).
 *
 * Vive en `lib/` (transversal, importable por cualquier capa) para que los BO
 * reflejables lo usen sin importar `security/` ni `routes/` (Art. 5.2). Nunca
 * contiene el token ni el `request` de Fastify.
 */
export interface UserContext {
  readonly usuarioId: string;
  readonly email: string;
  readonly perfiles: number[];
  readonly requestId: string;
  /** Cabecera `Idempotency-Key` de `CREATE_PAYMENT` (spec 015, Art. 4.2). */
  readonly idempotencyKey?: string;
}

/**
 * Claims mínimos del access token que el pipeline necesita para autorizar en
 * `cache-service` (Art. 3.3). No forma parte del contrato de los BO: vive aparte
 * de `UserContext` para no alterarlo (Art. 4.5). Nunca contiene el token.
 */
export interface AccessClaims {
  /** Claim `jti` del access token (uuid). */
  readonly jti: string;
  /** Claim `iat` en segundos Unix. */
  readonly iat: number;
}

/**
 * Claims del access token verificado (Art. 3.2). Es lo que devuelve el
 * `JwtVerifier`; `verifyJwt` lo traduce a `UserContext` + `AccessClaims`.
 */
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

import { createLocalJWKSet, decodeProtectedHeader, jwtVerify, type JSONWebKeySet } from 'jose';
import { ErrorNegocio } from '../errors/ErrorNegocio.js';
import type { AuthClient } from '../grpc/AuthClient.js';
import type { TokenClaims } from '../lib/context.js';

/**
 * Verificador local del access token (Art. 3.2). `api-delivery` **no** tiene par
 * de claves propio: obtiene el JWKS de `auth-service` por gRPC y verifica la
 * firma localmente con `jose`. Ante un `kid` desconocido (rotación) refresca una
 * vez y reintenta. Nunca registra el token ni hace HTTP entre servicios.
 */
export interface JwtVerifier {
  verify(token: string): Promise<TokenClaims>;
  refresh(): Promise<void>;
  readonly ready: boolean;
}

export interface JwtVerifierOptions {
  readonly issuer: string;
  readonly audience: string;
  readonly authClient: AuthClient;
}

/** `kid` del encabezado protegido, o `undefined` si el token es ilegible. */
const kidOf = (token: string): string | undefined => {
  try {
    const header = decodeProtectedHeader(token);
    return typeof header.kid === 'string' ? header.kid : undefined;
  } catch {
    return undefined;
  }
};

const toClaims = (payload: Record<string, unknown>): TokenClaims => {
  const perfiles = payload.perfiles;
  if (
    typeof payload.sub !== 'string' ||
    typeof payload.email !== 'string' ||
    typeof payload.jti !== 'string' ||
    typeof payload.iat !== 'number' ||
    typeof payload.exp !== 'number' ||
    typeof payload.iss !== 'string' ||
    typeof payload.aud !== 'string' ||
    !Array.isArray(perfiles) ||
    !perfiles.every((id) => typeof id === 'number')
  ) {
    throw ErrorNegocio.tokenInvalid();
  }
  return {
    sub: payload.sub,
    email: payload.email,
    perfiles,
    jti: payload.jti,
    iat: payload.iat,
    exp: payload.exp,
    iss: payload.iss,
    aud: payload.aud,
  };
};

/**
 * Crea el verificador y carga el JWKS **antes** de devolverlo: si falla, el
 * arranque termina (fail-fast, Q2). Las peticiones posteriores solo refrescan
 * ante un `kid` desconocido.
 */
export const createJwtVerifier = async (options: JwtVerifierOptions): Promise<JwtVerifier> => {
  let jwks: ReturnType<typeof createLocalJWKSet> | undefined;
  let kids = new Set<string>();
  let loading: Promise<void> | undefined;

  const doRefresh = async (): Promise<void> => {
    const { jwksJson } = await options.authClient.getJwks();
    const parsed = JSON.parse(jwksJson) as JSONWebKeySet;
    jwks = createLocalJWKSet(parsed);
    kids = new Set(
      parsed.keys
        .map((key) => key.kid)
        .filter((kid): kid is string => typeof kid === 'string' && kid.length > 0),
    );
  };

  // Una sola carga en vuelo: evita la estampida si varias peticiones ven el
  // mismo `kid` desconocido a la vez.
  const refresh = (): Promise<void> => {
    if (loading !== undefined) return loading;
    loading = doRefresh().finally(() => {
      loading = undefined;
    });
    return loading;
  };

  await refresh();

  const verifyOnce = async (token: string): Promise<TokenClaims> => {
    if (jwks === undefined) throw ErrorNegocio.tokenInvalid();
    try {
      const { payload } = await jwtVerify(token, jwks, {
        algorithms: ['EdDSA'],
        issuer: options.issuer,
        audience: options.audience,
      });
      return toClaims(payload as Record<string, unknown>);
    } catch (error) {
      if (error instanceof ErrorNegocio) throw error;
      throw ErrorNegocio.tokenInvalid();
    }
  };

  return {
    verify: async (token) => {
      if (jwks === undefined) throw ErrorNegocio.tokenInvalid();
      const kid = kidOf(token);
      if (kid !== undefined && !kids.has(kid)) await refresh();
      return verifyOnce(token);
    },
    refresh,
    get ready() {
      return jwks !== undefined;
    },
  };
};

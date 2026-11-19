import { createLocalJWKSet, decodeProtectedHeader, jwtVerify, type JSONWebKeySet } from 'jose';
// Trae `fastify` al programa para ampliar su módulo (Art. 3.2).
import type {} from 'fastify';
import type { AuthClient } from '../grpc/AuthClient.js';
import type { AccessClaims } from '../lib/context.js';

/**
 * Verificador local del access token (Art. 3.2).
 *
 * `api-viajes` **no** tiene par de claves propio: obtiene el JWKS de
 * `auth-service` por gRPC (`GetJwks`) y verifica la firma **localmente** con
 * `jose`. Ante un `kid` desconocido (rotación), refresca el JWKS **una vez** y
 * reintenta. Nunca registra el token.
 */
export interface JwtVerifier {
  /** Obtiene el JWKS de `auth-service` y lo cachea; lanza si falla (fail-fast). */
  load(): Promise<void>;
  /** `true` si hay JWKS cargado (`/readyz`, FR-014). */
  readonly ready: boolean;
  /** Verifica localmente; refresca ante `kid` desconocido. Lanza si es inválido. */
  verify(token: string): Promise<AccessClaims>;
}

export interface JwtVerifierDeps {
  readonly auth: AuthClient;
  readonly alg: 'EdDSA';
  readonly issuer: string;
  readonly audience: string;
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

export const createJwtVerifier = (deps: JwtVerifierDeps): JwtVerifier => {
  let jwks: ReturnType<typeof createLocalJWKSet> | undefined;
  let kids = new Set<string>();
  let loading: Promise<void> | undefined;

  const doLoad = async (): Promise<void> => {
    const { jwksJson } = await deps.auth.getJwks();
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
  const load = (): Promise<void> => {
    if (loading !== undefined) return loading;
    loading = doLoad().finally(() => {
      loading = undefined;
    });
    return loading;
  };

  const verifyOnce = async (token: string): Promise<AccessClaims> => {
    if (jwks === undefined) throw new Error('JWKS no cargado');
    const { payload } = await jwtVerify(token, jwks, {
      algorithms: [deps.alg],
      issuer: deps.issuer,
      audience: deps.audience,
    });
    return payload as unknown as AccessClaims;
  };

  const verify = async (token: string): Promise<AccessClaims> => {
    if (jwks === undefined) throw new Error('JWKS no cargado');
    try {
      return await verifyOnce(token);
    } catch (error) {
      const kid = kidOf(token);
      // Solo refresca si el `kid` es desconocido: expirado/firma inválida no
      // amerita otra descarga.
      if (kid === undefined || kids.has(kid)) throw error;
      await load();
      return verifyOnce(token);
    }
  };

  return {
    load,
    verify,
    get ready() {
      return jwks !== undefined;
    },
  };
};

declare module 'fastify' {
  interface FastifyInstance {
    /** Verificador local del access token, decorado por `buildApp` (Art. 3.2). */
    jwtVerifier: JwtVerifier;
  }
}

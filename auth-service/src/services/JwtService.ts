import { createPrivateKey, createPublicKey, randomUUID } from 'node:crypto';
import { SignJWT, exportJWK, jwtVerify, type JWK, type JWTVerifyOptions } from 'jose';

/** Configuración del `JwtService` (validada por `config/env.ts`). */
export interface JwtConfig {
  readonly alg: 'EdDSA';
  readonly kid: string;
  readonly issuer: string;
  readonly audience: string;
  /** PEM PKCS8 de la clave privada Ed25519. */
  readonly privateKeyPem: string;
  /** PEM SPKI de la clave pública Ed25519. */
  readonly publicKeyPem: string;
  /** Vida del access token en segundos. */
  readonly accessTtlSeconds: number;
}

/** Claims del access token (Art. 3.2). */
export interface AccessClaims {
  readonly sub: string;
  readonly email: string;
  readonly perfiles: number[];
  readonly jti: string;
  readonly iat: number;
  readonly exp: number;
  readonly iss: string;
  readonly aud: string;
}

/** Firma, verificación y JWKS del access token (FR-012). */
export interface JwtService {
  /** Firma un access token nuevo; devuelve el JWT, su `jti` y su TTL. */
  signAccess(input: {
    usuarioId: string;
    email: string;
    perfiles: number[];
  }): Promise<{ token: string; jti: string; expiresIn: number }>;
  /** Verifica firma y expiración con la clave pública. Lanza si es inválido. */
  verifyAccess(token: string): Promise<AccessClaims>;
  /** Clave pública en formato JWKS (sin material privado). */
  jwks(): Promise<{ keys: JWK[] }>;
}

/**
 * Crea el servicio de JWT. Las claves PEM se validan de forma **síncrona** en la
 * construcción: si faltan o son inválidas, lanza de inmediato (fail-fast,
 * NFR-005) y `buildApp` permanece síncrono. Nunca registra tokens (FR-015).
 */
export const createJwtService = (config: JwtConfig): JwtService => {
  // Falla al arrancar si el PEM es inválido (no se captura a propósito).
  const privateKey = createPrivateKey(config.privateKeyPem);
  const publicKey = createPublicKey(config.publicKeyPem);

  const verifyOptions: JWTVerifyOptions = {
    algorithms: [config.alg],
    issuer: config.issuer,
    audience: config.audience,
  };

  let jwksCache: { keys: JWK[] } | undefined;

  return {
    signAccess: async ({ usuarioId, email, perfiles }) => {
      const jti = randomUUID();
      const token = await new SignJWT({ email, perfiles })
        .setProtectedHeader({ alg: config.alg, kid: config.kid, typ: 'JWT' })
        .setSubject(usuarioId)
        .setJti(jti)
        .setIssuer(config.issuer)
        .setAudience(config.audience)
        .setIssuedAt()
        .setExpirationTime(`${config.accessTtlSeconds}s`)
        .sign(privateKey);
      return { token, jti, expiresIn: config.accessTtlSeconds };
    },

    verifyAccess: async (token) => {
      const { payload } = await jwtVerify(token, publicKey, verifyOptions);
      return payload as unknown as AccessClaims;
    },

    jwks: async () => {
      if (jwksCache) return jwksCache;
      const jwk = await exportJWK(publicKey);
      jwksCache = {
        keys: [{ ...jwk, kid: config.kid, alg: config.alg, use: 'sig' }],
      };
      return jwksCache;
    },
  };
};

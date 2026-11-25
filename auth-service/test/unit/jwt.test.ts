import { generateKeyPairSync } from 'node:crypto';
import { createLocalJWKSet, jwtVerify, type JSONWebKeySet } from 'jose';
import { describe, expect, it } from 'vitest';
import { createJwtService, type JwtConfig } from '../../src/services/JwtService.js';

// Par Ed25519 efímero para las pruebas (el real vive en `.env`, gitignored).
const { privateKey, publicKey } = generateKeyPairSync('ed25519');
const baseConfig: JwtConfig = {
  alg: 'EdDSA',
  kid: 'test-1',
  issuer: 'viceRides-auth',
  audience: 'viceRides',
  privateKeyPem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
  publicKeyPem: publicKey.export({ type: 'spki', format: 'pem' }).toString(),
  accessTtlSeconds: 900,
};

const identidad = { usuarioId: 'usuario-1', email: 'ana@example.com', perfiles: [2, 3] };

describe('services/JwtService', () => {
  it('AC-004: firma y verifica el access token con los claims esperados', async () => {
    const jwt = createJwtService(baseConfig);
    const { token, jti, expiresIn } = await jwt.signAccess(identidad);

    const claims = await jwt.verifyAccess(token);
    expect(claims.sub).toBe('usuario-1');
    expect(claims.email).toBe('ana@example.com');
    expect(claims.perfiles).toEqual([2, 3]);
    expect(claims.jti).toBe(jti);
    expect(claims.iss).toBe('viceRides-auth');
    expect(claims.aud).toBe('viceRides');
    expect(claims.exp - claims.iat).toBe(900);
    expect(expiresIn).toBe(900);
  });

  it('AC-004: rechaza un token manipulado', async () => {
    const jwt = createJwtService(baseConfig);
    const { token } = await jwt.signAccess(identidad);
    const manipulado = `${token.slice(0, -2)}${token.endsWith('AA') ? 'BB' : 'AA'}`;
    await expect(jwt.verifyAccess(manipulado)).rejects.toThrow();
  });

  it('AC-004: rechaza un token expirado', async () => {
    const jwt = createJwtService({ ...baseConfig, accessTtlSeconds: -10 });
    const { token } = await jwt.signAccess(identidad);
    await expect(jwt.verifyAccess(token)).rejects.toThrow();
  });

  it('AC-005: el JWKS publica la clave pública sin material privado', async () => {
    const jwt = createJwtService(baseConfig);
    const { keys } = await jwt.jwks();
    expect(keys).toHaveLength(1);

    const key = keys[0] as Record<string, unknown>;
    expect(key.kty).toBe('OKP');
    expect(key.crv).toBe('Ed25519');
    expect(key.kid).toBe('test-1');
    expect(key.alg).toBe('EdDSA');
    expect(key.use).toBe('sig');
    expect(typeof key.x).toBe('string');
    expect(key.d).toBeUndefined();
  });

  it('AC-004/AC-005: el token se verifica con la clave pública del JWKS', async () => {
    const jwt = createJwtService(baseConfig);
    const { token } = await jwt.signAccess(identidad);
    const jwks = (await jwt.jwks()) as JSONWebKeySet;

    const { payload } = await jwtVerify(token, createLocalJWKSet(jwks), {
      issuer: 'viceRides-auth',
      audience: 'viceRides',
    });
    expect(payload.sub).toBe('usuario-1');
  });

  it('NFR-005: falla al construir con una clave privada inválida', () => {
    expect(() => createJwtService({ ...baseConfig, privateKeyPem: 'no-es-un-pem' })).toThrow();
  });
});

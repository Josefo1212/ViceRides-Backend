import { randomUUID } from 'node:crypto';
import { exportJWK, generateKeyPair, SignJWT, type JWK } from 'jose';
import { describe, expect, it, vi } from 'vitest';
import type { AuthClient } from '../../src/grpc/AuthClient.js';
import { ErrorNegocio } from '../../src/errors/ErrorNegocio.js';
import { createJwtVerifier } from '../../src/services/JwtVerifier.js';

const issuer = 'viceRides-auth';
const audience = 'viceRides';

const fakeAuth = (jwks: { keys: JWK[] }) => {
  const calls = { getJwks: 0 };
  const jwksJson = () => JSON.stringify(jwks);
  const client: AuthClient = {
    getJwks: vi.fn(async () => {
      calls.getJwks += 1;
      return { jwksJson: jwksJson() };
    }),
    getUserContext: vi.fn(async () => {
      throw new Error('no usado en 020');
    }),
    close: vi.fn(),
  };
  return { client, calls, setKeys: (keys: JWK[]) => (jwks.keys = keys) };
};

const keyPair = async (kid: string) => {
  const { privateKey, publicKey } = await generateKeyPair('EdDSA');
  const jwk = await exportJWK(publicKey);
  return { privateKey, jwk: { ...jwk, kid, alg: 'EdDSA', use: 'sig' } as JWK };
};

const sign = async (
  privateKey: CryptoKey,
  kid: string,
  options: { expiresIn?: string; issuer?: string; audience?: string } = {},
): Promise<string> =>
  new SignJWT({ email: 'user@example.com', perfiles: [2, 7] })
    .setProtectedHeader({ alg: 'EdDSA', kid, typ: 'JWT' })
    .setSubject('user-1')
    .setJti(randomUUID())
    .setIssuer(options.issuer ?? issuer)
    .setAudience(options.audience ?? audience)
    .setIssuedAt()
    .setExpirationTime(options.expiresIn ?? '5m')
    .sign(privateKey);

describe('JwtVerifier (T-009 / FR-007 / AC-004 / AC-005)', () => {
  it('carga el JWKS al arrancar y extrae los claims del token', async () => {
    const { privateKey, jwk } = await keyPair('kid-1');
    const auth = fakeAuth({ keys: [jwk] });
    const verifier = await createJwtVerifier({ issuer, audience, authClient: auth.client });

    const claims = await verifier.verify(await sign(privateKey, 'kid-1'));

    expect(auth.calls.getJwks).toBe(1);
    expect(claims).toMatchObject({
      sub: 'user-1',
      email: 'user@example.com',
      perfiles: [2, 7],
      jti: expect.any(String),
      iat: expect.any(Number),
      exp: expect.any(Number),
      iss: issuer,
      aud: audience,
    });
  });

  it('rechaza tokens expirados o con iss/aud incorrectos', async () => {
    const { privateKey, jwk } = await keyPair('kid-1');
    const auth = fakeAuth({ keys: [jwk] });
    const verifier = await createJwtVerifier({ issuer, audience, authClient: auth.client });

    await expect(
      verifier.verify(await sign(privateKey, 'kid-1', { expiresIn: '-1s' })),
    ).rejects.toBeInstanceOf(ErrorNegocio);
    await expect(
      verifier.verify(await sign(privateKey, 'kid-1', { issuer: 'otro' })),
    ).rejects.toMatchObject({ code: 'AUTH_TOKEN_INVALID' });
    await expect(
      verifier.verify(await sign(privateKey, 'kid-1', { audience: 'otra' })),
    ).rejects.toMatchObject({ code: 'AUTH_TOKEN_INVALID' });
  });

  it('refresca el JWKS ante un kid desconocido', async () => {
    const first = await keyPair('kid-1');
    const second = await keyPair('kid-2');
    const auth = fakeAuth({ keys: [first.jwk] });
    const verifier = await createJwtVerifier({ issuer, audience, authClient: auth.client });

    auth.setKeys([second.jwk]);
    const claims = await verifier.verify(await sign(second.privateKey, 'kid-2'));

    expect(claims.sub).toBe('user-1');
    expect(auth.calls.getJwks).toBe(2);
  });

  it('falla rápido si el JWKS no está disponible al arrancar', async () => {
    const auth = fakeAuth({ keys: [] });
    auth.client.getJwks = vi.fn(async () => {
      throw new Error('auth-service caído');
    });

    await expect(createJwtVerifier({ issuer, audience, authClient: auth.client })).rejects.toThrow(
      'auth-service caído',
    );
  });
});

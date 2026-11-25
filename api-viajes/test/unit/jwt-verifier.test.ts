import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createJwtVerifier, type JwtVerifier } from '../../src/services/JwtVerifier.js';
import { createFakeAuthClient, startAuthDouble, type AuthDouble } from '../support/auth.js';

const ISSUER = 'viceRides-auth';
const AUDIENCE = 'viceRides';

let double: AuthDouble;
let otro: AuthDouble;

/** JWKS del doble con el `kid` reemplazado (simula rotación de clave). */
const conKid = (jwksJson: string, kid: string): string => {
  const jwks = JSON.parse(jwksJson) as { keys: Record<string, unknown>[] };
  return JSON.stringify({ keys: jwks.keys.map((key) => ({ ...key, kid })) });
};

/**
 * Verificación local con JWKS remoto (Art. 3.2). El transporte es un doble en
 * memoria; la criptografía (firma/verificación) es real.
 */
describe('services/JwtVerifier', () => {
  beforeAll(async () => {
    double = await startAuthDouble({ kid: 'test-1', issuer: ISSUER, audience: AUDIENCE });
    otro = await startAuthDouble({ kid: 'test-1', issuer: ISSUER, audience: AUDIENCE });
  });

  afterAll(async () => {
    await double.stop();
    await otro.stop();
  });

  it('AC-004: verify falla antes de cargar el JWKS', async () => {
    const verifier = createJwtVerifier({
      auth: createFakeAuthClient(double.jwksJson),
      alg: 'EdDSA',
      issuer: ISSUER,
      audience: AUDIENCE,
    });
    expect(verifier.ready).toBe(false);
    const token = await double.signAccess({ sub: 'u-1' });
    await expect(verifier.verify(token)).rejects.toThrow();
  });

  it('AC-004: load habilita ready y verifica un token válido', async () => {
    const verifier = createJwtVerifier({
      auth: createFakeAuthClient(double.jwksJson),
      alg: 'EdDSA',
      issuer: ISSUER,
      audience: AUDIENCE,
    });
    await verifier.load();
    expect(verifier.ready).toBe(true);

    const token = await double.signAccess({
      sub: 'u-1',
      email: 'ana@example.com',
      perfiles: [2, 3],
    });
    const claims = await verifier.verify(token);
    expect(claims.sub).toBe('u-1');
    expect(claims.email).toBe('ana@example.com');
    expect(claims.perfiles).toEqual([2, 3]);
    expect(typeof claims.jti).toBe('string');
    expect(typeof claims.iat).toBe('number');
  });

  it('AC-005: rechaza un token expirado', async () => {
    const verifier = createJwtVerifier({
      auth: createFakeAuthClient(double.jwksJson),
      alg: 'EdDSA',
      issuer: ISSUER,
      audience: AUDIENCE,
    });
    await verifier.load();
    const token = await double.signAccess({ sub: 'u-1', expiresIn: '-10s' });
    await expect(verifier.verify(token)).rejects.toThrow();
  });

  it('AC-005: rechaza un token firmado con otra clave', async () => {
    const verifier = createJwtVerifier({
      auth: createFakeAuthClient(double.jwksJson),
      alg: 'EdDSA',
      issuer: ISSUER,
      audience: AUDIENCE,
    });
    await verifier.load();
    const token = await otro.signAccess({ sub: 'u-1' });
    await expect(verifier.verify(token)).rejects.toThrow();
  });

  it('AC-005: rechaza issuer o audience distintos', async () => {
    const verifier = createJwtVerifier({
      auth: createFakeAuthClient(double.jwksJson),
      alg: 'EdDSA',
      issuer: ISSUER,
      audience: AUDIENCE,
    });
    await verifier.load();
    const malIss = await double.signAccess({ sub: 'u-1', issuer: 'otro' });
    const malAud = await double.signAccess({ sub: 'u-1', audience: 'otra' });
    await expect(verifier.verify(malIss)).rejects.toThrow();
    await expect(verifier.verify(malAud)).rejects.toThrow();
  });

  it('AC-006: un kid desconocido dispara un solo load y reintenta', async () => {
    const fake = createFakeAuthClient(conKid(double.jwksJson, 'test-1'));
    const verifier: JwtVerifier = createJwtVerifier({
      auth: fake,
      alg: 'EdDSA',
      issuer: ISSUER,
      audience: AUDIENCE,
    });
    await verifier.load();
    expect(fake.jwksCalls).toBe(1);

    // Rotación: el JWKS ya trae el kid nuevo y el token se firma con él.
    fake.setJwks(conKid(double.jwksJson, 'test-2'));
    const token = await double.signAccess({ sub: 'u-1', kid: 'test-2' });

    const claims = await verifier.verify(token);
    expect(claims.sub).toBe('u-1');
    expect(fake.jwksCalls).toBe(2);
  });
});

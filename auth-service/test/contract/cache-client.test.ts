import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as grpc from '@grpc/grpc-js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createCacheClient, type CacheClient } from '../../src/grpc/CacheClient.js';
import { PROTO_PATH, Reason } from '../../src/grpc/proto.js';
import { nowSeconds, permissionKey, startCacheDouble, type CacheDouble } from '../support/cache.js';

const ADMIN_TOKEN = 'token-de-contrato';
const PERFIL_CON_PERMISO = 3;
const PERFIL_SIN_PERMISO = 9;
const OWNER_PROTO = join(
  import.meta.dirname,
  '..',
  '..',
  '..',
  'cache-service',
  'proto',
  'cache.proto',
);

let double: CacheDouble;
let client: CacheClient;
let clientMalo: CacheClient;

const resolve = (overrides: Record<string, unknown> = {}) =>
  client.resolveAndAuthorize({
    jti: 'jti-base',
    userId: 'usuario-base',
    iat: nowSeconds(),
    perfilIds: [PERFIL_CON_PERMISO],
    action: 'GET_MY_PROFILE',
    ...overrides,
  });

/**
 * Contrato de `CacheClient` contra un servidor gRPC **real** que implementa el
 * **mismo** `cache.proto` (NFR-004). No toca la BD ni depende de `cache-service`.
 */
describe('grpc/contract: CacheClient contra el doble sobre el mismo cache.proto', () => {
  beforeAll(async () => {
    double = await startCacheDouble({
      actions: new Map([
        ['GET_MY_PROFILE', { subsistema: 'Security', clase: 'Perfil', metodo: 'miPerfil' }],
      ]),
      permissions: new Set([permissionKey('Security', 'Perfil', 'miPerfil', PERFIL_CON_PERMISO)]),
      adminToken: ADMIN_TOKEN,
    });
    client = createCacheClient({
      address: double.address,
      adminToken: ADMIN_TOKEN,
      timeoutMs: 2_000,
    });
    clientMalo = createCacheClient({
      address: double.address,
      adminToken: 'token-incorrecto',
      timeoutMs: 2_000,
    });
  });

  afterAll(async () => {
    client.close();
    clientMalo.close();
    await double.stop();
  });

  it('AC-001: ResolveAndAuthorizeAction devuelve OK con la ubicación resuelta', async () => {
    const response = await resolve();
    expect(response).toMatchObject({
      allowed: true,
      subsistema: 'Security',
      clase: 'Perfil',
      metodo: 'miPerfil',
      reason: Reason.OK,
    });
  });

  it('AC-001: action desconocida → UNKNOWN_ACTION sin ubicación', async () => {
    const response = await resolve({ action: 'NO_EXISTE' });
    expect(response).toMatchObject({
      allowed: false,
      subsistema: '',
      clase: '',
      metodo: '',
      reason: Reason.UNKNOWN_ACTION,
    });
  });

  it('AC-001: action conocida sin permiso → FORBIDDEN con ubicación', async () => {
    const response = await resolve({ perfilIds: [PERFIL_SIN_PERMISO] });
    expect(response).toMatchObject({
      allowed: false,
      subsistema: 'Security',
      clase: 'Perfil',
      metodo: 'miPerfil',
      reason: Reason.FORBIDDEN,
    });
  });

  it('AC-009: RevokeToken con credencial válida revoca el jti', async () => {
    const ack = await client.revokeToken({ jti: 'jti-revocado', expiresAt: nowSeconds() + 600 });
    expect(ack.ok).toBe(true);
    expect(double.isRevoked('jti-revocado')).toBe(true);
    expect((await resolve({ jti: 'jti-revocado' })).reason).toBe(Reason.REVOKED);
  });

  it('AC-009: RevokeToken sin credencial válida → UNAUTHENTICATED', async () => {
    await expect(
      clientMalo.revokeToken({ jti: 'jti-malo', expiresAt: nowSeconds() + 600 }),
    ).rejects.toMatchObject({ code: grpc.status.UNAUTHENTICATED });
  });

  it('AC-009: RevokeUserTokens invalida los tokens con iat < since', async () => {
    const since = nowSeconds();
    const ack = await client.revokeUserTokens({ userId: 'usuario-revocado', since });
    expect(ack.ok).toBe(true);

    const viejo = await resolve({ userId: 'usuario-revocado', iat: since - 60 });
    expect(viejo.reason).toBe(Reason.REVOKED);
    // iat >= since sigue vigente (Q2 del contrato).
    const nuevo = await resolve({ userId: 'usuario-revocado', iat: since });
    expect(nuevo.reason).toBe(Reason.OK);
  });

  it('AC-009: RevokeUserTokens sin credencial válida → UNAUTHENTICATED', async () => {
    await expect(
      clientMalo.revokeUserTokens({ userId: 'usuario-malo', since: nowSeconds() }),
    ).rejects.toMatchObject({ code: grpc.status.UNAUTHENTICATED });
  });

  it('AC-009: ReloadPermissions devuelve los conteos', async () => {
    const response = await client.reloadPermissions();
    expect(response).toEqual({ ok: true, actionCount: 1, permissionCount: 1 });
  });

  it('AC-009: ReloadPermissions sin credencial válida → UNAUTHENTICATED', async () => {
    await expect(clientMalo.reloadPermissions()).rejects.toMatchObject({
      code: grpc.status.UNAUTHENTICATED,
    });
  });

  it('AC-009: la lectura es abierta (el cliente nunca envía x-cache-token)', () => {
    expect(double.readTokens.length).toBeGreaterThan(0);
    expect(double.readTokens.every((token) => token === undefined)).toBe(true);
  });

  it('AC-014: la copia del contrato coincide byte a byte con la del dueño', () => {
    expect(readFileSync(PROTO_PATH)).toEqual(readFileSync(OWNER_PROTO));
  });
});

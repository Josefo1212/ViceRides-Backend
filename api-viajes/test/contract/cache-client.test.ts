import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createCacheClient, type CacheClient } from '../../src/grpc/CacheClient.js';
import { Reason } from '../../src/grpc/proto.js';
import { permissionKey, startCacheDouble, type CacheDouble } from '../support/cache.js';

const PERFIL_CON_PERMISO = 3;
const PERFIL_SIN_PERMISO = 9;

let double: CacheDouble;
let client: CacheClient;

const nowSeconds = (): number => Math.floor(Date.now() / 1000);

const resolve = (overrides: Record<string, unknown> = {}) =>
  client.resolveAndAuthorize({
    jti: 'jti-base',
    userId: 'usuario-base',
    iat: nowSeconds(),
    perfilIds: [PERFIL_CON_PERMISO],
    action: 'GET_MY_CONTEXT',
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
        ['GET_MY_CONTEXT', { subsistema: 'Trips', clase: 'Contexto', metodo: 'miContexto' }],
      ]),
      permissions: new Set([permissionKey('Trips', 'Contexto', 'miContexto', PERFIL_CON_PERMISO)]),
    });
    client = createCacheClient({ address: double.address, timeoutMs: 2_000 });
  });

  afterAll(async () => {
    client.close();
    await double.stop();
  });

  it('AC-008: ResolveAndAuthorizeAction devuelve OK con la ubicación resuelta', async () => {
    const response = await resolve();
    expect(response).toMatchObject({
      allowed: true,
      subsistema: 'Trips',
      clase: 'Contexto',
      metodo: 'miContexto',
      reason: Reason.OK,
    });
  });

  it('AC-008: action desconocida → UNKNOWN_ACTION sin ubicación', async () => {
    const response = await resolve({ action: 'NO_EXISTE' });
    expect(response).toMatchObject({
      allowed: false,
      subsistema: '',
      clase: '',
      metodo: '',
      reason: Reason.UNKNOWN_ACTION,
    });
  });

  it('AC-008: action conocida sin permiso → FORBIDDEN con ubicación', async () => {
    const response = await resolve({ perfilIds: [PERFIL_SIN_PERMISO] });
    expect(response).toMatchObject({
      allowed: false,
      subsistema: 'Trips',
      clase: 'Contexto',
      metodo: 'miContexto',
      reason: Reason.FORBIDDEN,
    });
  });

  it('AC-017: el cliente solo expone lectura (resolveAndAuthorize y close)', () => {
    expect(Object.keys(client).sort()).toEqual(['close', 'resolveAndAuthorize']);
  });

  it('AC-008: la petición viaja sin credencial interna', () => {
    expect(double.resolveCalls.length).toBeGreaterThan(0);
    expect(double.resolveCalls[0]).toMatchObject({ action: 'GET_MY_CONTEXT' });
  });
});

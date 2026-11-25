import * as grpc from '@grpc/grpc-js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadCacheProto, Reason } from '../../src/grpc/proto.js';
import * as cacheClientModule from '../../src/grpc/CacheClient.js';
import { createCacheClient, type CacheClient } from '../../src/grpc/CacheClient.js';
import type { ResolveAndAuthorizeActionRequest } from '../../src/grpc/proto.js';

const requestIds: (string | undefined)[] = [];

const server = new grpc.Server();
server.addService(loadCacheProto().serviceDefinition, {
  ResolveAndAuthorizeAction: (
    call: grpc.ServerUnaryCall<ResolveAndAuthorizeActionRequest, object>,
    callback: grpc.sendUnaryData<object>,
  ) => {
    requestIds.push(call.metadata.get('x-request-id')[0]?.toString());
    const reason =
      call.request.action === 'OK'
        ? Reason.OK
        : call.request.action === 'REVOKED'
          ? Reason.REVOKED
          : call.request.action === 'FORBIDDEN'
            ? Reason.FORBIDDEN
            : Reason.UNKNOWN_ACTION;
    callback(null, {
      allowed: reason === Reason.OK,
      subsistema: reason === Reason.OK ? 'Delivery' : '',
      clase: reason === Reason.OK ? 'Contexto' : '',
      metodo: reason === Reason.OK ? 'miContexto' : '',
      reason,
    });
  },
} as grpc.UntypedServiceImplementation);

let address: string;

beforeAll(async () => {
  const port = await new Promise<number>((resolvePort, reject) => {
    server.bindAsync('127.0.0.1:0', grpc.ServerCredentials.createInsecure(), (error, boundPort) =>
      error ? reject(error) : resolvePort(boundPort),
    );
  });
  address = `127.0.0.1:${port}`;
});

afterAll(
  () =>
    new Promise<void>((resolveStop, reject) =>
      server.tryShutdown((error) => (error ? reject(error) : resolveStop())),
    ),
);

const input = (action: string): ResolveAndAuthorizeActionRequest => ({
  jti: 'jti-1',
  userId: 'user-1',
  iat: 1_700_000_000,
  perfilIds: [2],
  action,
});

const client = (target = address): CacheClient =>
  createCacheClient({ address: target, timeoutMs: 2000 });

describe('cliente de cache-service (T-008 / FR-006 / AC-006…AC-008)', () => {
  it('resuelve la action y devuelve el descriptor elegido por el caché', async () => {
    const cache = client();
    try {
      const response = await cache.resolveAndAuthorize(input('OK'), 'req-rbac');
      expect(response).toMatchObject({
        allowed: true,
        subsistema: 'Delivery',
        clase: 'Contexto',
        metodo: 'miContexto',
        reason: Reason.OK,
      });
      expect(requestIds.at(-1)).toBe('req-rbac');
    } finally {
      cache.close();
    }
  });

  it.each([
    ['REVOKED', Reason.REVOKED],
    ['FORBIDDEN', Reason.FORBIDDEN],
    ['OTRA', Reason.UNKNOWN_ACTION],
  ] as const)('propaga el reason %s', async (action, reason) => {
    const cache = client();
    try {
      const response = await cache.resolveAndAuthorize(input(action));
      expect(response.reason).toBe(reason);
      expect(response.allowed).toBe(false);
    } finally {
      cache.close();
    }
  });

  it('rechaza ante fallo de transporte (base del 503)', async () => {
    const cache = client('127.0.0.1:1');
    try {
      await expect(cache.resolveAndAuthorize(input('OK'))).rejects.toBeInstanceOf(Error);
    } finally {
      cache.close();
    }
  });

  it('no expone RPC de escritura ni credencial interna', () => {
    expect(Object.keys(cacheClientModule)).toEqual(['createCacheClient']);
  });
});

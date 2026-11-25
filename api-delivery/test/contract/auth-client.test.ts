import * as grpc from '@grpc/grpc-js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadAuthProto } from '../../src/grpc/authProto.js';
import { createAuthClient, type AuthClient } from '../../src/grpc/AuthClient.js';

const jwksJson = JSON.stringify({ keys: [{ kty: 'OKP', kid: 'test-kid' }] });
const requestIds: (string | undefined)[] = [];
let slow = false;

const server = new grpc.Server();
server.addService(loadAuthProto().serviceDefinition, {
  GetJwks: (call: grpc.ServerUnaryCall<object, object>, callback: grpc.sendUnaryData<object>) => {
    requestIds.push(call.metadata.get('x-request-id')[0]?.toString());
    const reply = () => callback(null, { jwksJson });
    if (slow) setTimeout(reply, 200);
    else reply();
  },
  GetUserContext: (
    call: grpc.ServerUnaryCall<{ userId: string }, object>,
    callback: grpc.sendUnaryData<object>,
  ) => {
    requestIds.push(call.metadata.get('x-request-id')[0]?.toString());
    callback(null, {
      found: true,
      userId: call.request.userId,
      email: 'viajero@example.com',
      ciudadId: 7,
      ciudad: 'Guadalajara',
      entidadFederal: 'Jalisco',
      active: true,
      profiles: [{ id: 2, name: 'Pasajero' }],
      personaId: 'persona-1',
      fullName: 'Viajero Prueba',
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

const client = (timeoutMs = 2000): AuthClient => createAuthClient({ address, timeoutMs });

describe('cliente de auth-service (T-007 / FR-006 / AC-004)', () => {
  it('obtiene el JWKS por gRPC y propaga x-request-id', async () => {
    const auth = client();
    try {
      const response = await auth.getJwks('req-jwks');
      expect(response.jwksJson).toBe(jwksJson);
      expect(requestIds.at(-1)).toBe('req-jwks');
    } finally {
      auth.close();
    }
  });

  it('resuelve el contexto del usuario por gRPC (disponible sin cablear)', async () => {
    const auth = client();
    try {
      const response = await auth.getUserContext({ userId: 'user-1' }, 'req-context');
      expect(response).toMatchObject({
        found: true,
        userId: 'user-1',
        email: 'viajero@example.com',
        ciudad: 'Guadalajara',
        profiles: [{ id: 2, name: 'Pasajero' }],
      });
      expect(requestIds.at(-1)).toBe('req-context');
    } finally {
      auth.close();
    }
  });

  it('respeta el deadline y rechaza si auth-service no responde', async () => {
    const auth = client(40);
    slow = true;
    try {
      await expect(auth.getJwks('req-slow')).rejects.toMatchObject({ code: 4 });
    } finally {
      slow = false;
      auth.close();
    }
  });
});

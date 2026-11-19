import { describe, expect, it } from 'vitest';
import * as protoModule from '../../src/grpc/proto.js';
import { loadAuthProto } from '../../src/grpc/authProto.js';
import { loadCacheProto, Reason } from '../../src/grpc/proto.js';

describe('grpc/proto', () => {
  it('AC-017: el módulo de cache solo expone la lectura (sin credencial interna)', () => {
    // El `.proto` del dueño declara también las escrituras, pero este módulo no
    // las tipa ni exporta la credencial interna (Art. 3.7).
    expect(Object.keys(protoModule).sort()).toEqual(['PROTO_PATH', 'Reason', 'loadCacheProto']);
    expect(loadCacheProto().serviceDefinition).toHaveProperty('ResolveAndAuthorizeAction');
  });

  it('AC-017: expone el enum Reason del contrato', () => {
    expect(Reason).toEqual({ OK: 0, REVOKED: 1, FORBIDDEN: 2, UNKNOWN_ACTION: 3 });
  });

  it('AC-019: el contrato de auth-service expone sus RPC de identidad', () => {
    const { serviceDefinition } = loadAuthProto();
    expect(Object.keys(serviceDefinition).sort()).toEqual([
      'GetJwks',
      'GetPersonasContext',
      'GetUserContext',
    ]);
  });
});

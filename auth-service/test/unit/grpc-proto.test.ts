import { describe, expect, it } from 'vitest';
import { CREDENTIAL_HEADER, loadCacheProto, PROTO_PATH, Reason } from '../../src/grpc/proto.js';

interface EnumValue {
  readonly name: string;
  readonly number: number;
}

interface MessageDefinitionLike {
  readonly type: {
    readonly enumType?: readonly {
      readonly name: string;
      readonly value: readonly EnumValue[];
    }[];
  };
}

describe('grpc/proto', () => {
  it('AC-001: define CacheService con los cuatro RPC y sin generación de código', () => {
    const { serviceDefinition, clientConstructor } = loadCacheProto();
    expect(Object.keys(serviceDefinition).sort()).toEqual([
      'ReloadPermissions',
      'ResolveAndAuthorizeAction',
      'RevokeToken',
      'RevokeUserTokens',
    ]);
    // El constructor del cliente proviene de la carga en runtime del `.proto`.
    expect(clientConstructor.service).toBe(serviceDefinition);
  });

  it('AC-001: el enum Reason del .proto coincide con las constantes tipadas', () => {
    const { packageDefinition } = loadCacheProto();
    const response = packageDefinition[
      'vicerides.cache.v1.ResolveAndAuthorizeActionResponse'
    ] as unknown as MessageDefinitionLike;

    const reason = response.type.enumType?.find((enumType) => enumType.name === 'Reason');
    const fromProto = Object.fromEntries((reason?.value ?? []).map((e) => [e.name, e.number]));

    expect(fromProto).toEqual({ ...Reason });
  });

  it('AC-001: la copia del contrato se resuelve relativa al módulo', () => {
    expect(PROTO_PATH.endsWith('/proto/cache.proto')).toBe(true);
    expect(CREDENTIAL_HEADER).toBe('x-cache-token');
  });
});

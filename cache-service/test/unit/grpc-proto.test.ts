import { describe, expect, it } from 'vitest';
import { loadCacheProto, Reason } from '../../src/grpc/proto.js';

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
  it('AC-001: define CacheService con los cuatro RPC', () => {
    const { serviceDefinition } = loadCacheProto();
    expect(Object.keys(serviceDefinition).sort()).toEqual([
      'ReloadPermissions',
      'ResolveAndAuthorizeAction',
      'RevokeToken',
      'RevokeUserTokens',
    ]);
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
});

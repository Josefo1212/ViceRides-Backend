import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { AUTH_PROTO_PATH, loadAuthProto } from '../../src/grpc/authProto.js';
import { DELIVERY_PROTO_PATH, loadDeliveryProto } from '../../src/grpc/deliveryProto.js';
import * as cacheProto from '../../src/grpc/proto.js';
import { PROTO_PATH, loadCacheProto } from '../../src/grpc/proto.js';

type MessageDefinition = { type: { field: { name: string }[] } };

const fieldNames = (definition: unknown): string[] =>
  (definition as MessageDefinition).type.field.map((field) => field.name);

const copied = (name: string): Buffer =>
  readFileSync(new URL(`../../proto/${name}`, import.meta.url));

const owned = (name: string, owner: string): Buffer =>
  readFileSync(new URL(`../../../${owner}/proto/${name}`, import.meta.url));

describe('contratos gRPC consumidos (T-003 / FR-005 / AC-012)', () => {
  it('guarda copias byte-idénticas de auth.proto y cache.proto', () => {
    expect(AUTH_PROTO_PATH).toContain('proto/auth.proto');
    expect(PROTO_PATH).toContain('proto/cache.proto');
    expect(copied('auth.proto').equals(owned('auth.proto', 'auth-service'))).toBe(true);
    expect(copied('cache.proto').equals(owned('cache.proto', 'cache-service'))).toBe(true);
  });

  it('expone solo el RPC de lectura del caché con nombres camelCase', () => {
    const { serviceDefinition, packageDefinition } = loadCacheProto();

    // El proto del dueño declara también las escrituras; este módulo no las
    // tipa ni expone (Art. 3.7).
    expect(Object.keys(cacheProto).sort()).toEqual(['PROTO_PATH', 'Reason', 'loadCacheProto']);
    expect(serviceDefinition).toHaveProperty('ResolveAndAuthorizeAction');
    const fields = fieldNames(
      packageDefinition['vicerides.cache.v1.ResolveAndAuthorizeActionRequest'],
    );
    expect(fields).toContain('perfilIds');
    expect(fields).not.toContain('perfil_ids');
  });

  it('carga GetJwks y GetUserContext del contrato de auth-service', () => {
    const { serviceDefinition, packageDefinition } = loadAuthProto();

    expect(Object.keys(serviceDefinition)).toContain('GetJwks');
    expect(Object.keys(serviceDefinition)).toContain('GetUserContext');
    const fields = fieldNames(packageDefinition['vicerides.auth.v1.GetJwksResponse']);
    expect(fields).toContain('jwksJson');
  });

  it('publica delivery.proto y la copia del gateway es byte-idéntica', () => {
    expect(DELIVERY_PROTO_PATH).toContain('proto/delivery.proto');
    expect(copied('delivery.proto').equals(owned('delivery.proto', 'gateway'))).toBe(true);
    const { serviceDefinition } = loadDeliveryProto();
    expect(Object.keys(serviceDefinition)).toEqual(['Execute']);
  });
});

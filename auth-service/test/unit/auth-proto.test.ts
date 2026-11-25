import { describe, expect, it } from 'vitest';
import { AUTH_PROTO_PATH, loadAuthProto } from '../../src/grpc/authProto.js';

interface FieldDefinitionLike {
  readonly name: string;
}

interface MessageDefinitionLike {
  readonly type: {
    readonly field?: readonly FieldDefinitionLike[];
  };
}

/** Nombres de campo de un mensaje del paquete cargado. */
const fieldNames = (packageDefinition: unknown, message: string): string[] => {
  const definition = (packageDefinition as Record<string, MessageDefinitionLike>)[
    `vicerides.auth.v1.${message}`
  ];
  return (definition?.type.field ?? []).map((field) => field.name);
};

describe('grpc/authProto', () => {
  it('AC-001: define AuthService con sus RPC, sin generación de código', () => {
    const { serviceDefinition, clientConstructor } = loadAuthProto();
    expect(Object.keys(serviceDefinition).sort()).toEqual([
      'Execute',
      'GetJwks',
      'GetPersonasContext',
      'GetUserContext',
    ]);
    // El constructor del cliente proviene de la carga en runtime del `.proto`.
    expect(clientConstructor.service).toBe(serviceDefinition);
  });

  it('AC-001: los mensajes exponen los campos del contrato', () => {
    const { packageDefinition } = loadAuthProto();
    expect(fieldNames(packageDefinition, 'GetUserContextRequest')).toEqual(['userId']);
    expect(fieldNames(packageDefinition, 'Profile')).toEqual(['id', 'name']);
    expect(fieldNames(packageDefinition, 'GetUserContextResponse')).toEqual([
      'found',
      'userId',
      'email',
      'ciudadId',
      'ciudad',
      'entidadFederal',
      'active',
      'profiles',
      'personaId',
      'fullName',
    ]);
    expect(fieldNames(packageDefinition, 'GetJwksResponse')).toEqual(['jwksJson']);
    expect(fieldNames(packageDefinition, 'ExecuteRequest')).toEqual(['action', 'params']);
    expect(fieldNames(packageDefinition, 'ExecuteResponse')).toEqual([
      'ok',
      'data',
      'status',
      'code',
      'detail',
      'instance',
    ]);
  });

  it('AC-019: declara el RPC GetPersonasContext y sus mensajes (resolución en lote)', () => {
    const { packageDefinition } = loadAuthProto();
    expect(fieldNames(packageDefinition, 'GetPersonasContextRequest')).toEqual(['personaIds']);
    expect(fieldNames(packageDefinition, 'PersonaContext')).toEqual([
      'found',
      'personaId',
      'userId',
      'email',
      'fullName',
      'active',
      'ciudadId',
    ]);
    expect(fieldNames(packageDefinition, 'GetPersonasContextResponse')).toEqual(['personas']);
  });

  it('AC-001: el contrato propio se resuelve relativo al módulo', () => {
    expect(AUTH_PROTO_PATH.endsWith('/proto/auth.proto')).toBe(true);
  });
});

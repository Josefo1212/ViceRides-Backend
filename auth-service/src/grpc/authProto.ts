import { fileURLToPath } from 'node:url';
import * as grpc from '@grpc/grpc-js';
import * as protoLoader from '@grpc/proto-loader';
import type { StructValue } from './struct.js';

/**
 * Contrato **propio** de `auth-service` (dueño, Art. 4.1). La ruta se resuelve
 * **relativa al módulo** (NFR-002): desde `src/grpc/` y desde `dist/grpc/`
 * apunta al mismo `proto/auth.proto` (no se copia a `dist/`).
 */
export const AUTH_PROTO_PATH = fileURLToPath(new URL('../../proto/auth.proto', import.meta.url));

// Mismas opciones que el contrato de `cache-service`: keepCase conserva los
// campos en camelCase (Art. 4.1); longs/enums como Number. Sin generación de
// código: el contrato se carga en runtime y se tipa a mano.
const LOADER_OPTIONS: protoLoader.Options = {
  keepCase: true,
  longs: Number,
  enums: Number,
  defaults: true,
  oneofs: true,
};

export interface GetUserContextRequest {
  userId: string;
}

export interface Profile {
  id: number;
  name: string;
}

export interface GetUserContextResponse {
  found: boolean;
  userId: string;
  email: string;
  ciudadId: number;
  ciudad: string;
  entidadFederal: string;
  active: boolean;
  profiles: Profile[];
  personaId: string;
  fullName: string;
}

export interface GetPersonasContextRequest {
  personaIds: string[];
}

export interface PersonaContext {
  found: boolean;
  personaId: string;
  userId: string;
  email: string;
  fullName: string;
  active: boolean;
  ciudadId: number;
}

export interface GetPersonasContextResponse {
  personas: PersonaContext[];
}

/** Mensaje vacío: `Record<string, never>` en vez de una interfaz vacía. */
export type GetJwksRequest = Record<string, never>;

export interface GetJwksResponse {
  jwksJson: string;
}

/** RPC aditivo `Execute` (spec 001): misma semántica que `POST /execute`. */
export interface ExecuteRequest {
  action: string;
  params: StructValue;
}

export interface ExecuteResponse {
  ok: boolean;
  data: StructValue;
  status: number;
  code: string;
  detail: string;
  instance: string;
}

export interface LoadedAuthProto {
  readonly packageDefinition: protoLoader.PackageDefinition;
  readonly serviceDefinition: grpc.ServiceDefinition;
  readonly clientConstructor: grpc.ServiceClientConstructor;
}

/** Vista tipada del paquete cargado (nombres con puntos → objetos anidados). */
interface AuthPackage {
  vicerides: {
    auth: {
      v1: {
        AuthService: grpc.ServiceClientConstructor;
      };
    };
  };
}

let cached: LoadedAuthProto | undefined;

/** Carga (una sola vez) el contrato propio y devuelve su definición y constructor. */
export const loadAuthProto = (): LoadedAuthProto => {
  if (cached !== undefined) return cached;
  const packageDefinition = protoLoader.loadSync(AUTH_PROTO_PATH, LOADER_OPTIONS);
  const loaded = grpc.loadPackageDefinition(packageDefinition) as unknown as AuthPackage;
  const clientConstructor = loaded.vicerides.auth.v1.AuthService;
  cached = { packageDefinition, serviceDefinition: clientConstructor.service, clientConstructor };
  return cached;
};

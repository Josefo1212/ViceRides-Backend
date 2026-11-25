import { fileURLToPath } from 'node:url';
import * as grpc from '@grpc/grpc-js';
import * as protoLoader from '@grpc/proto-loader';
import type { StructValue } from './struct.js';

/**
 * Contrato **propio** de `api-viajes` (dueño, Art. 4.1). La ruta se resuelve
 * relativa al módulo: desde `src/grpc/` y desde `dist/grpc/` apunta al mismo
 * `proto/viajes.proto`.
 */
export const VIAJES_PROTO_PATH = fileURLToPath(
  new URL('../../proto/viajes.proto', import.meta.url),
);

const LOADER_OPTIONS: protoLoader.Options = {
  keepCase: true,
  longs: Number,
  enums: Number,
  defaults: true,
  oneofs: true,
};

/** RPC `Execute` (spec 001): misma semántica que `POST /execute`. */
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

export interface LoadedViajesProto {
  readonly packageDefinition: protoLoader.PackageDefinition;
  readonly serviceDefinition: grpc.ServiceDefinition;
  readonly clientConstructor: grpc.ServiceClientConstructor;
}

interface ViajesPackage {
  vicerides: {
    viajes: {
      v1: {
        ViajesService: grpc.ServiceClientConstructor;
      };
    };
  };
}

let cached: LoadedViajesProto | undefined;

/** Carga (una sola vez) el contrato propio y devuelve su definición y constructor. */
export const loadViajesProto = (): LoadedViajesProto => {
  if (cached !== undefined) return cached;
  const packageDefinition = protoLoader.loadSync(VIAJES_PROTO_PATH, LOADER_OPTIONS);
  const loaded = grpc.loadPackageDefinition(packageDefinition) as unknown as ViajesPackage;
  const clientConstructor = loaded.vicerides.viajes.v1.ViajesService;
  cached = { packageDefinition, serviceDefinition: clientConstructor.service, clientConstructor };
  return cached;
};

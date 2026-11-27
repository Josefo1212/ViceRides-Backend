import { fileURLToPath } from 'node:url';
import * as grpc from '@grpc/grpc-js';
import * as protoLoader from '@grpc/proto-loader';
import type { StructValue } from './struct.js';

/**
 * Contrato **propio** de `api-delivery` (dueño, Art. 4.1). La ruta se resuelve
 * relativa al módulo: desde `src/grpc/` y desde `dist/grpc/` apunta al mismo
 * `proto/delivery.proto` (no se copia a `dist/`).
 */
export const DELIVERY_PROTO_PATH = fileURLToPath(
  new URL('../../proto/delivery.proto', import.meta.url),
);

const LOADER_OPTIONS: protoLoader.Options = {
  keepCase: true,
  longs: Number,
  enums: Number,
  defaults: true,
  oneofs: true,
};

/** RPC `Execute`: misma semántica que `POST /execute`. */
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

export interface LoadedDeliveryProto {
  readonly packageDefinition: protoLoader.PackageDefinition;
  readonly serviceDefinition: grpc.ServiceDefinition;
  readonly clientConstructor: grpc.ServiceClientConstructor;
}

interface DeliveryPackage {
  vicerides: {
    delivery: {
      v1: {
        DeliveryService: grpc.ServiceClientConstructor;
      };
    };
  };
}

let cached: LoadedDeliveryProto | undefined;

/** Carga (una sola vez) el contrato propio y devuelve su definición y constructor. */
export const loadDeliveryProto = (): LoadedDeliveryProto => {
  if (cached !== undefined) return cached;
  const packageDefinition = protoLoader.loadSync(DELIVERY_PROTO_PATH, LOADER_OPTIONS);
  const loaded = grpc.loadPackageDefinition(packageDefinition) as unknown as DeliveryPackage;
  const clientConstructor = loaded.vicerides.delivery.v1.DeliveryService;
  cached = { packageDefinition, serviceDefinition: clientConstructor.service, clientConstructor };
  return cached;
};

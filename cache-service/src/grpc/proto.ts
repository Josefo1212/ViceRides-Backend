import { fileURLToPath } from 'node:url';
import * as grpc from '@grpc/grpc-js';
import * as protoLoader from '@grpc/proto-loader';

/**
 * Ruta del contrato resuelta **relativa al módulo** (NFR-004): desde `src/grpc/`
 * y desde `dist/grpc/` apunta al mismo `proto/cache.proto` (no se copia).
 */
export const PROTO_PATH = fileURLToPath(new URL('../../proto/cache.proto', import.meta.url));

// keepCase conserva los nombres tal cual (campos en camelCase, Art. 4.1);
// longs/enums como Number para tratar segundos y Reason sin traducir cadenas.
const LOADER_OPTIONS: protoLoader.Options = {
  keepCase: true,
  longs: Number,
  enums: Number,
  defaults: true,
  oneofs: true,
};

/** Enum `Reason` del proto (debe coincidir con `proto/cache.proto`). */
export const Reason = {
  OK: 0,
  REVOKED: 1,
  FORBIDDEN: 2,
  UNKNOWN_ACTION: 3,
} as const;
export type Reason = (typeof Reason)[keyof typeof Reason];

export interface ResolveAndAuthorizeActionRequest {
  jti: string;
  userId: string;
  iat: number;
  perfilIds: number[];
  action: string;
}

export interface ResolveAndAuthorizeActionResponse {
  allowed: boolean;
  subsistema: string;
  clase: string;
  metodo: string;
  reason: Reason;
}

export interface RevokeTokenRequest {
  jti: string;
  expiresAt: number;
}

export interface RevokeUserTokensRequest {
  userId: string;
  since: number;
}

export interface Ack {
  ok: boolean;
}

/** Mensaje vacío: `Record<string, never>` en vez de una interfaz vacía. */
export type ReloadPermissionsRequest = Record<string, never>;

export interface ReloadPermissionsResponse {
  ok: boolean;
  actionCount: number;
  permissionCount: number;
}

export interface LoadedCacheProto {
  readonly packageDefinition: protoLoader.PackageDefinition;
  readonly serviceDefinition: grpc.ServiceDefinition;
}

/** Vista tipada del paquete cargado (nombres con puntos → objetos anidados). */
interface CachePackage {
  vicerides: {
    cache: {
      v1: {
        CacheService: grpc.ServiceClientConstructor;
      };
    };
  };
}

let cached: LoadedCacheProto | undefined;

/** Carga (una sola vez) el contrato y devuelve su definición de servicio. */
export const loadCacheProto = (): LoadedCacheProto => {
  if (cached !== undefined) return cached;
  const packageDefinition = protoLoader.loadSync(PROTO_PATH, LOADER_OPTIONS);
  const loaded = grpc.loadPackageDefinition(packageDefinition) as unknown as CachePackage;
  cached = { packageDefinition, serviceDefinition: loaded.vicerides.cache.v1.CacheService.service };
  return cached;
};

import { fileURLToPath } from 'node:url';
import * as grpc from '@grpc/grpc-js';
import * as protoLoader from '@grpc/proto-loader';

/**
 * Copia de **solo lectura** del contrato de `cache-service` (dueño), sincronizada
 * con `pnpm run proto:sync` y **nunca editada a mano** (Art. 4.1).
 *
 * La ruta se resuelve **relativa al módulo** (NFR-003): desde `src/grpc/` y desde
 * `dist/grpc/` apunta al mismo `proto/cache.proto` (no se copia a `dist/`).
 */
export const PROTO_PATH = fileURLToPath(new URL('../../proto/cache.proto', import.meta.url));

// keepCase conserva los nombres tal cual (campos en camelCase, métodos en
// PascalCase); longs/enums como Number para tratar segundos y Reason sin
// traducir cadenas. Mismas opciones que el dueño para no introducir deriva.
const LOADER_OPTIONS: protoLoader.Options = {
  keepCase: true,
  longs: Number,
  enums: Number,
  defaults: true,
  oneofs: true,
};

/** Header gRPC con la credencial interna de las escrituras (Art. 3.7). */
export const CREDENTIAL_HEADER = 'x-cache-token';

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
  readonly clientConstructor: grpc.ServiceClientConstructor;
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

/** Carga (una sola vez) el contrato y devuelve su definición y constructor. */
export const loadCacheProto = (): LoadedCacheProto => {
  if (cached !== undefined) return cached;
  const packageDefinition = protoLoader.loadSync(PROTO_PATH, LOADER_OPTIONS);
  const loaded = grpc.loadPackageDefinition(packageDefinition) as unknown as CachePackage;
  const clientConstructor = loaded.vicerides.cache.v1.CacheService;
  cached = { packageDefinition, serviceDefinition: clientConstructor.service, clientConstructor };
  return cached;
};

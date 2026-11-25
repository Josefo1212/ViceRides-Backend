import * as grpc from '@grpc/grpc-js';
import {
  CREDENTIAL_HEADER,
  loadCacheProto,
  type Ack,
  type ReloadPermissionsRequest,
  type ReloadPermissionsResponse,
  type ResolveAndAuthorizeActionRequest,
  type ResolveAndAuthorizeActionResponse,
  type RevokeTokenRequest,
  type RevokeUserTokensRequest,
} from './proto.js';

/**
 * Cliente gRPC de `cache-service` (FR-002, Art. 1.2).
 *
 * Expone los **cuatro** RPC del contrato (Q1): `resolveAndAuthorize` y
 * `revokeToken` los usa el camino actual; `revokeUserTokens`/`reloadPermissions`
 * los consumirá `006-rbac-admin`. Las **escrituras** adjuntan la credencial
 * interna (`x-cache-token`) en la metadata (Art. 3.7); la lectura va abierta.
 * Toda llamada lleva **deadline** (FR-009) y la credencial nunca se registra.
 */
export interface CacheClient {
  resolveAndAuthorize(
    input: ResolveAndAuthorizeActionRequest,
  ): Promise<ResolveAndAuthorizeActionResponse>;
  revokeToken(input: RevokeTokenRequest): Promise<Ack>;
  revokeUserTokens(input: RevokeUserTokensRequest): Promise<Ack>;
  reloadPermissions(): Promise<ReloadPermissionsResponse>;
  /** Cierra el canal gRPC (síncrono). */
  close(): void;
}

export interface CacheClientOptions {
  /** `host:puerto` de `cache-service` (`CACHE_GRPC_ADDRESS`). */
  readonly address: string;
  /** Credencial interna de las escrituras (`CACHE_ADMIN_TOKEN`); nunca se registra. */
  readonly adminToken: string;
  /** Deadline por llamada en ms (`CACHE_GRPC_TIMEOUT_MS`). */
  readonly timeoutMs: number;
}

type UnaryCallback<Res> = (error: grpc.ServiceError | null, response?: Res) => void;
type RawMethod<Req, Res> = (
  request: Req,
  metadata: grpc.Metadata,
  options: grpc.CallOptions,
  callback: UnaryCallback<Res>,
) => grpc.ClientUnaryCall;

/** Vista tipada del cliente generado en runtime (métodos en `PascalCase`). */
interface RawCacheClient extends grpc.Client {
  ResolveAndAuthorizeAction: RawMethod<
    ResolveAndAuthorizeActionRequest,
    ResolveAndAuthorizeActionResponse
  >;
  RevokeToken: RawMethod<RevokeTokenRequest, Ack>;
  RevokeUserTokens: RawMethod<RevokeUserTokensRequest, Ack>;
  ReloadPermissions: RawMethod<ReloadPermissionsRequest, ReloadPermissionsResponse>;
}

export const createCacheClient = (options: CacheClientOptions): CacheClient => {
  const { clientConstructor } = loadCacheProto();
  const raw = new clientConstructor(
    options.address,
    grpc.credentials.createInsecure(),
  ) as unknown as RawCacheClient;

  const writeMetadata = new grpc.Metadata();
  writeMetadata.set(CREDENTIAL_HEADER, options.adminToken);

  // Los métodos generados dependen de `this`: se invocan sobre el cliente.
  const unary = <Req, Res>(
    method: RawMethod<Req, Res>,
    request: Req,
    metadata: grpc.Metadata,
  ): Promise<Res> =>
    new Promise<Res>((resolve, reject) => {
      const deadline = new Date(Date.now() + options.timeoutMs);
      method.call(raw, request, metadata, { deadline }, (error, response) => {
        if (error !== null) {
          reject(error);
          return;
        }
        resolve(response as Res);
      });
    });

  return {
    resolveAndAuthorize: (input) =>
      unary(raw.ResolveAndAuthorizeAction, input, new grpc.Metadata()),
    revokeToken: (input) => unary(raw.RevokeToken, input, writeMetadata),
    revokeUserTokens: (input) => unary(raw.RevokeUserTokens, input, writeMetadata),
    reloadPermissions: () => unary(raw.ReloadPermissions, {}, writeMetadata),
    close: () => raw.close(),
  };
};

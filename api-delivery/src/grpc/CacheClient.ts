import * as grpc from '@grpc/grpc-js';
import {
  loadCacheProto,
  type ResolveAndAuthorizeActionRequest,
  type ResolveAndAuthorizeActionResponse,
} from './proto.js';

/**
 * Cliente gRPC de `cache-service` (**solo lectura**, Art. 3.7). Expone únicamente
 * `resolveAndAuthorize`: ni los RPC de escritura (`RevokeToken`,
 * `RevokeUserTokens`, `ReloadPermissions`) ni la credencial interna. Sin
 * mapas RBAC ni revocaciones en la RAM de delivery (NFR-002).
 */
export interface CacheClient {
  resolveAndAuthorize(
    input: ResolveAndAuthorizeActionRequest,
    requestId?: string,
  ): Promise<ResolveAndAuthorizeActionResponse>;
  /** Cierra el canal gRPC (síncrono). */
  close(): void;
}

export interface CacheClientOptions {
  /** `host:puerto` de `cache-service` (`CACHE_GRPC_ADDRESS`). */
  readonly address: string;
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
}

export const createCacheClient = (options: CacheClientOptions): CacheClient => {
  const { clientConstructor } = loadCacheProto();
  const raw = new clientConstructor(
    options.address,
    grpc.credentials.createInsecure(),
  ) as unknown as RawCacheClient;

  const resolveAndAuthorize = (
    input: ResolveAndAuthorizeActionRequest,
    requestId?: string,
  ): Promise<ResolveAndAuthorizeActionResponse> =>
    new Promise<ResolveAndAuthorizeActionResponse>((resolve, reject) => {
      const metadata = new grpc.Metadata();
      if (requestId !== undefined) metadata.set('x-request-id', requestId);
      const deadline = new Date(Date.now() + options.timeoutMs);
      raw.ResolveAndAuthorizeAction.call(raw, input, metadata, { deadline }, (error, response) => {
        if (error !== null) {
          reject(error);
          return;
        }
        resolve(response as ResolveAndAuthorizeActionResponse);
      });
    });

  return { resolveAndAuthorize, close: () => raw.close() };
};

import * as grpc from '@grpc/grpc-js';
import {
  loadCacheProto,
  type ResolveAndAuthorizeActionRequest,
  type ResolveAndAuthorizeActionResponse,
} from './proto.js';

/**
 * Cliente gRPC de `cache-service` (**solo lectura**, Art. 3.7).
 *
 * `api-viajes` únicamente resuelve y autoriza `actions`: expone
 * `resolveAndAuthorize` y `close`. **No** declara los RPC de escritura
 * (`RevokeToken`, `RevokeUserTokens`, `ReloadPermissions`) ni maneja la
 * credencial interna; la lectura va **abierta** (metadata vacía). Toda llamada
 * lleva **deadline** (FR-007) y el token nunca se registra.
 */
export interface CacheClient {
  resolveAndAuthorize(
    input: ResolveAndAuthorizeActionRequest,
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

  // Los métodos generados dependen de `this`: se invocan sobre el cliente.
  const unary = <Req, Res>(method: RawMethod<Req, Res>, request: Req): Promise<Res> =>
    new Promise<Res>((resolve, reject) => {
      const deadline = new Date(Date.now() + options.timeoutMs);
      method.call(raw, request, new grpc.Metadata(), { deadline }, (error, response) => {
        if (error !== null) {
          reject(error);
          return;
        }
        resolve(response as Res);
      });
    });

  return {
    resolveAndAuthorize: (input) => unary(raw.ResolveAndAuthorizeAction, input),
    close: () => raw.close(),
  };
};

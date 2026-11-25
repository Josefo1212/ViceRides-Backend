import * as grpc from '@grpc/grpc-js';
import {
  loadAuthProto,
  type GetJwksResponse,
  type GetUserContextRequest,
  type GetUserContextResponse,
} from './authProto.js';

/**
 * Cliente gRPC de `auth-service` (**solo lectura**, Art. 1.2).
 *
 * `getJwks` alimenta la verificación local del JWT (Art. 3.2); `getUserContext`
 * queda disponible desde `020` sin cablear en un BO hasta `021` (Q5). Sin HTTP
 * entre servicios. Toda llamada lleva deadline y, si se conoce, `x-request-id`.
 */
export interface AuthClient {
  getJwks(requestId?: string): Promise<GetJwksResponse>;
  getUserContext(input: GetUserContextRequest, requestId?: string): Promise<GetUserContextResponse>;
  /** Cierra el canal gRPC (síncrono). */
  close(): void;
}

export interface AuthClientOptions {
  /** `host:puerto` de `auth-service` (`AUTH_GRPC_ADDRESS`). */
  readonly address: string;
  /** Deadline por llamada en ms (`AUTH_GRPC_TIMEOUT_MS`). */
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
interface RawAuthClient extends grpc.Client {
  GetJwks: RawMethod<Record<string, never>, GetJwksResponse>;
  GetUserContext: RawMethod<GetUserContextRequest, GetUserContextResponse>;
}

export const createAuthClient = (options: AuthClientOptions): AuthClient => {
  const { clientConstructor } = loadAuthProto();
  const raw = new clientConstructor(
    options.address,
    grpc.credentials.createInsecure(),
  ) as unknown as RawAuthClient;

  const unary = <Req, Res>(
    method: RawMethod<Req, Res>,
    request: Req,
    requestId?: string,
  ): Promise<Res> =>
    new Promise<Res>((resolve, reject) => {
      const metadata = new grpc.Metadata();
      if (requestId !== undefined) metadata.set('x-request-id', requestId);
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
    getJwks: (requestId) => unary(raw.GetJwks, {}, requestId),
    getUserContext: (input, requestId) => unary(raw.GetUserContext, input, requestId),
    close: () => raw.close(),
  };
};

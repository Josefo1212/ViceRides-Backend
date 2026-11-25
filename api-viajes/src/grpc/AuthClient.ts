import * as grpc from '@grpc/grpc-js';
import {
  loadAuthProto,
  type GetJwksResponse,
  type GetPersonasContextRequest,
  type GetPersonasContextResponse,
  type GetUserContextRequest,
  type GetUserContextResponse,
} from './authProto.js';

/**
 * Cliente gRPC de `auth-service` (**solo lectura**, Art. 1.2).
 *
 * Expone `getJwks` (clave pública para verificar la firma localmente, Art. 3.2),
 * `getUserContext` (contexto de usuario) y `getPersonasContext` (identidad en
 * lote, para `012`+). No hay escrituras. Toda llamada lleva **deadline** (FR-008)
 * y el token nunca se registra.
 */
export interface AuthClient {
  getJwks(): Promise<GetJwksResponse>;
  getUserContext(input: GetUserContextRequest): Promise<GetUserContextResponse>;
  getPersonasContext(input: GetPersonasContextRequest): Promise<GetPersonasContextResponse>;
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
  GetPersonasContext: RawMethod<GetPersonasContextRequest, GetPersonasContextResponse>;
}

export const createAuthClient = (options: AuthClientOptions): AuthClient => {
  const { clientConstructor } = loadAuthProto();
  const raw = new clientConstructor(
    options.address,
    grpc.credentials.createInsecure(),
  ) as unknown as RawAuthClient;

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
    getJwks: () => unary(raw.GetJwks, {}),
    getUserContext: (input) => unary(raw.GetUserContext, input),
    getPersonasContext: (input) => unary(raw.GetPersonasContext, input),
    close: () => raw.close(),
  };
};

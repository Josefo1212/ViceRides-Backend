import * as grpc from '@grpc/grpc-js';
import type { StructValue } from '../lib/struct.js';
import type { LoadedProto } from './loadProto.js';

export interface ExecuteRequestWire {
  action: string;
  params: StructValue;
}

export interface ExecuteResponseWire {
  ok: boolean;
  data: StructValue;
  status: number;
  code: string;
  detail: string;
  instance: string;
}

export interface ExecuteClient {
  execute(request: ExecuteRequestWire, metadata: grpc.Metadata): Promise<ExecuteResponseWire>;
  close(): void;
}

type ClienteConExecute = grpc.Client & {
  Execute: (
    request: ExecuteRequestWire,
    metadata: grpc.Metadata,
    options: grpc.CallOptions,
    callback: (error: grpc.ServiceError | null, response?: ExecuteResponseWire) => void,
  ) => grpc.ClientUnaryCall;
};

/** Cliente generico del RPC Execute: sin codigo generado ni logica de negocio. */
export const createExecuteClient = (
  proto: LoadedProto,
  address: string,
  timeoutMs: number,
): ExecuteClient => {
  const client = new proto.clientConstructor(
    address,
    grpc.credentials.createInsecure(),
  ) as unknown as ClienteConExecute;

  const execute = (request: ExecuteRequestWire, metadata: grpc.Metadata) =>
    new Promise<ExecuteResponseWire>((resolve, reject) => {
      const deadline = new Date(Date.now() + timeoutMs);
      client.Execute(request, metadata, { deadline }, (error, response) => {
        if (error !== null) {
          reject(error);
          return;
        }
        if (response === undefined) {
          reject(new Error('respuesta gRPC vacia'));
          return;
        }
        resolve(response);
      });
    });

  const close = (): void => client.close();
  return { execute, close };
};

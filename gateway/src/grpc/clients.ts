import type { Config } from '../config/env.js';
import { createExecuteClient, type ExecuteClient } from './ExecuteClient.js';
import { loadProto } from './loadProto.js';

export interface GatewayClients {
  readonly auth: ExecuteClient;
  readonly viajes: ExecuteClient;
  close(): void;
}

/** Un cliente por servicio, ambos sobre protozos propiedad de los servicios. */
export const createClients = (config: Config): GatewayClients => {
  const auth = createExecuteClient(
    loadProto('../../proto/auth.proto', ['vicerides', 'auth', 'v1'], 'AuthService'),
    config.AUTH_GRPC_ADDRESS,
    config.GRPC_TIMEOUT_MS,
  );
  const viajes = createExecuteClient(
    loadProto('../../proto/viajes.proto', ['vicerides', 'viajes', 'v1'], 'ViajesService'),
    config.VIAJES_GRPC_ADDRESS,
    config.GRPC_TIMEOUT_MS,
  );
  const close = (): void => {
    auth.close();
    viajes.close();
  };
  return { auth, viajes, close };
};

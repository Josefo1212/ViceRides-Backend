import type { Config } from '../config/env.js';
import { createExecuteClient, type ExecuteClient } from './ExecuteClient.js';
import { loadProto } from './loadProto.js';

export interface GatewayClients {
  readonly auth: ExecuteClient;
  readonly viajes: ExecuteClient;
  readonly delivery: ExecuteClient;
  close(): void;
}

/** Un cliente por servicio, todos sobre protos propiedad de los servicios. */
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
  const delivery = createExecuteClient(
    loadProto('../../proto/delivery.proto', ['vicerides', 'delivery', 'v1'], 'DeliveryService'),
    config.DELIVERY_GRPC_ADDRESS,
    config.GRPC_TIMEOUT_MS,
  );
  const close = (): void => {
    auth.close();
    viajes.close();
    delivery.close();
  };
  return { auth, viajes, delivery, close };
};

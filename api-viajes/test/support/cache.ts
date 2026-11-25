import * as grpc from '@grpc/grpc-js';
import type { CacheClient } from '../../src/grpc/CacheClient.js';
import {
  loadCacheProto,
  Reason,
  type ResolveAndAuthorizeActionRequest,
  type ResolveAndAuthorizeActionResponse,
} from '../../src/grpc/proto.js';

/** Acción resuelta por el doble (nunca proviene de la entrada del cliente). */
export interface CacheDoubleAction {
  readonly subsistema: string;
  readonly clase: string;
  readonly metodo: string;
}

export interface CacheDoubleOptions {
  /** `action` → ubicación (`Trips.Contexto.miContexto`). */
  readonly actions?: ReadonlyMap<string, CacheDoubleAction>;
  /** Llaves de permiso `Subsistema_Clase_metodo_perfilId`. */
  readonly permissions?: ReadonlySet<string>;
  /** `iat` anterior a este instante se considera revocado (arranque del cache). */
  readonly startTimeSeconds?: number;
}

export interface CacheDouble {
  readonly address: string;
  /** Peticiones recibidas por `ResolveAndAuthorizeAction`, en orden. */
  readonly resolveCalls: readonly ResolveAndAuthorizeActionRequest[];
  /** `jti` que el doble considera revocados. */
  isRevoked(jti: string): boolean;
  stop(): Promise<void>;
}

/** Llave de permiso `Subsistema_Clase_metodo_perfilId` (Art. 3.3). */
export const permissionKey = (
  subsistema: string,
  clase: string,
  metodo: string,
  perfilId: number,
): string => `${subsistema}_${clase}_${metodo}_${perfilId}`;

type UnaryHandler<Req, Res> = (
  call: grpc.ServerUnaryCall<Req, Res>,
  callback: grpc.sendUnaryData<Res>,
) => void;

/**
 * Servidor gRPC **real** en proceso que implementa `cache.proto` sobre el
 * **mismo** `.proto` (NFR-004): transporte real, sin contenedores ni depender de
 * que `cache-service` esté en marcha. Reproduce la precedencia del dueño
 * (`REVOKED → UNKNOWN_ACTION → FORBIDDEN → OK`) y **no** implementa las
 * escrituras (el proto las declara, pero `api-viajes` nunca las invoca).
 */
export const startCacheDouble = async (options: CacheDoubleOptions = {}): Promise<CacheDouble> => {
  const actions = options.actions ?? new Map<string, CacheDoubleAction>();
  const permissions = options.permissions ?? new Set<string>();
  const startTimeSeconds = options.startTimeSeconds ?? 0;

  const revokedJtis = new Set<string>();
  const resolveCalls: ResolveAndAuthorizeActionRequest[] = [];

  const resolve: UnaryHandler<
    ResolveAndAuthorizeActionRequest,
    ResolveAndAuthorizeActionResponse
  > = (call, callback) => {
    const request = call.request;
    resolveCalls.push(request);
    const action = typeof request.action === 'string' ? request.action : '';
    if (action.trim().length === 0) {
      callback({ code: grpc.status.INVALID_ARGUMENT, details: 'invalid argument' });
      return;
    }

    if (revokedJtis.has(request.jti) || request.iat < startTimeSeconds) {
      callback(null, {
        allowed: false,
        subsistema: '',
        clase: '',
        metodo: '',
        reason: Reason.REVOKED,
      });
      return;
    }

    const descriptor = actions.get(action);
    if (descriptor === undefined) {
      callback(null, {
        allowed: false,
        subsistema: '',
        clase: '',
        metodo: '',
        reason: Reason.UNKNOWN_ACTION,
      });
      return;
    }

    const allowed = request.perfilIds.some((perfilId) =>
      permissions.has(
        permissionKey(descriptor.subsistema, descriptor.clase, descriptor.metodo, perfilId),
      ),
    );
    callback(null, {
      allowed,
      subsistema: descriptor.subsistema,
      clase: descriptor.clase,
      metodo: descriptor.metodo,
      reason: allowed ? Reason.OK : Reason.FORBIDDEN,
    });
  };

  const server = new grpc.Server();
  server.addService(loadCacheProto().serviceDefinition, { ResolveAndAuthorizeAction: resolve });

  const port = await new Promise<number>((resolvePort, reject) => {
    server.bindAsync('127.0.0.1:0', grpc.ServerCredentials.createInsecure(), (error, boundPort) => {
      if (error) {
        reject(error);
        return;
      }
      resolvePort(boundPort);
    });
  });

  return {
    address: `127.0.0.1:${port}`,
    resolveCalls,
    isRevoked: (jti) => revokedJtis.has(jti),
    stop: () =>
      new Promise<void>((resolveStop, reject) => {
        server.tryShutdown((error) => (error ? reject(error) : resolveStop()));
      }),
  };
};

/** Doble en memoria de `CacheClient` para pruebas sin transporte. */
export interface FakeCacheClient extends CacheClient {
  /** Programa la respuesta de `resolveAndAuthorize`. */
  setResolve(response: ResolveAndAuthorizeActionResponse): void;
  /** Hace que `resolveAndAuthorize` rechace (simula cache caído/timeout). */
  failResolve(error?: Error): void;
  /** Peticiones recibidas por `resolveAndAuthorize`, en orden. */
  readonly resolveCalls: readonly ResolveAndAuthorizeActionRequest[];
  readonly closed: boolean;
}

export const createFakeCacheClient = (): FakeCacheClient => {
  let resolveResult: ResolveAndAuthorizeActionResponse | Error = {
    allowed: true,
    subsistema: 'Trips',
    clase: 'Contexto',
    metodo: 'miContexto',
    reason: Reason.OK,
  };
  const resolveCalls: ResolveAndAuthorizeActionRequest[] = [];
  let closed = false;

  return {
    resolveAndAuthorize: async (input) => {
      resolveCalls.push(input);
      if (resolveResult instanceof Error) throw resolveResult;
      return resolveResult;
    },
    close: () => {
      closed = true;
    },
    setResolve: (response) => {
      resolveResult = response;
    },
    failResolve: (error = new Error('cache-service no disponible')) => {
      resolveResult = error;
    },
    resolveCalls,
    get closed() {
      return closed;
    },
  };
};

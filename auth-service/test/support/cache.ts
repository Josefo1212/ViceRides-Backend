import * as grpc from '@grpc/grpc-js';
import type { CacheClient } from '../../src/grpc/CacheClient.js';
import {
  CREDENTIAL_HEADER,
  loadCacheProto,
  Reason,
  type Ack,
  type ReloadPermissionsResponse,
  type ResolveAndAuthorizeActionRequest,
  type ResolveAndAuthorizeActionResponse,
  type RevokeTokenRequest,
  type RevokeUserTokensRequest,
} from '../../src/grpc/proto.js';

/** Acción resuelta por el doble (nunca proviene de la entrada del cliente). */
export interface CacheDoubleAction {
  readonly subsistema: string;
  readonly clase: string;
  readonly metodo: string;
}

export interface CacheDoubleOptions {
  /** `action` → ubicación (`Security.Perfil.miPerfil`). */
  readonly actions?: ReadonlyMap<string, CacheDoubleAction>;
  /** Llaves de permiso `Subsistema_Clase_metodo_perfilId`. */
  readonly permissions?: ReadonlySet<string>;
  /** Credencial interna esperada en las escrituras (Art. 3.7). */
  readonly adminToken?: string;
  /** `iat` anterior a este instante se considera revocado (arranque del cache). */
  readonly startTimeSeconds?: number;
}

export interface CacheDouble {
  readonly address: string;
  readonly adminToken: string;
  /** Credencial vista en cada lectura (`undefined` si no se envió). */
  readonly readTokens: readonly (string | undefined)[];
  /** Peticiones recibidas por `ResolveAndAuthorizeAction`, en orden. */
  readonly resolveCalls: readonly ResolveAndAuthorizeActionRequest[];
  /** Peticiones recibidas por `RevokeUserTokens`, en orden (spec 006). */
  readonly revokedUserEntries: readonly RevokeUserTokensRequest[];
  /** Veces que se recibió `ReloadPermissions` (spec 006). */
  readonly reloadCount: number;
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

const nowSeconds = (): number => Math.floor(Date.now() / 1000);

/**
 * Servidor gRPC **real** en proceso que implementa `cache.proto` sobre el
 * **mismo** `.proto` (NFR-004): transporte real, sin contenedores ni depender de
 * que `cache-service` esté en marcha. Reproduce la precedencia del dueño
 * (`REVOKED → UNKNOWN_ACTION → FORBIDDEN → OK`) y exige la credencial en las
 * escrituras (`UNAUTHENTICATED` si falta).
 */
export const startCacheDouble = async (options: CacheDoubleOptions = {}): Promise<CacheDouble> => {
  const actions = options.actions ?? new Map<string, CacheDoubleAction>();
  const permissions = options.permissions ?? new Set<string>();
  const adminToken = options.adminToken ?? 'token-de-prueba';
  const startTimeSeconds = options.startTimeSeconds ?? 0;

  const revokedJtis = new Map<string, number>();
  const revokedUsers = new Map<string, number>();
  const readTokens: (string | undefined)[] = [];
  const resolveCalls: ResolveAndAuthorizeActionRequest[] = [];
  const revokedUserEntries: RevokeUserTokensRequest[] = [];
  let reloadCount = 0;

  const isWriteAuthorized = (metadata: grpc.Metadata): boolean =>
    metadata.get(CREDENTIAL_HEADER)[0] === adminToken;

  const unauthenticated = (callback: grpc.sendUnaryData<never>): void =>
    callback({ code: grpc.status.UNAUTHENTICATED, details: 'unauthenticated' });

  const resolve: UnaryHandler<
    ResolveAndAuthorizeActionRequest,
    ResolveAndAuthorizeActionResponse
  > = (call, callback) => {
    const request = call.request;
    const credential = call.metadata.get(CREDENTIAL_HEADER)[0];
    readTokens.push(typeof credential === 'string' ? credential : undefined);
    resolveCalls.push(request);
    const action = typeof request.action === 'string' ? request.action : '';
    if (action.trim().length === 0) {
      callback({ code: grpc.status.INVALID_ARGUMENT, details: 'invalid argument' });
      return;
    }

    const userSince = revokedUsers.get(request.userId);
    const revoked =
      revokedJtis.has(request.jti) ||
      (userSince !== undefined && request.iat < userSince) ||
      request.iat < startTimeSeconds;
    if (revoked) {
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

  const revokeToken: UnaryHandler<RevokeTokenRequest, Ack> = (call, callback) => {
    if (!isWriteAuthorized(call.metadata)) {
      unauthenticated(callback);
      return;
    }
    revokedJtis.set(call.request.jti, call.request.expiresAt);
    callback(null, { ok: true });
  };

  const revokeUserTokens: UnaryHandler<RevokeUserTokensRequest, Ack> = (call, callback) => {
    if (!isWriteAuthorized(call.metadata)) {
      unauthenticated(callback);
      return;
    }
    revokedUserEntries.push(call.request);
    revokedUsers.set(call.request.userId, call.request.since);
    callback(null, { ok: true });
  };

  const reloadPermissions: UnaryHandler<Record<string, never>, ReloadPermissionsResponse> = (
    call,
    callback,
  ) => {
    if (!isWriteAuthorized(call.metadata)) {
      unauthenticated(callback);
      return;
    }
    reloadCount += 1;
    callback(null, { ok: true, actionCount: actions.size, permissionCount: permissions.size });
  };

  const server = new grpc.Server();
  server.addService(loadCacheProto().serviceDefinition, {
    ResolveAndAuthorizeAction: resolve,
    RevokeToken: revokeToken,
    RevokeUserTokens: revokeUserTokens,
    ReloadPermissions: reloadPermissions,
  });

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
    adminToken,
    readTokens,
    resolveCalls,
    revokedUserEntries,
    get reloadCount() {
      return reloadCount;
    },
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
  /** Hace que `revokeToken` rechace (simula cache caído al notificar el logout). */
  failRevoke(error?: Error | null): void;
  /** Peticiones recibidas por `resolveAndAuthorize`, en orden. */
  readonly resolveCalls: readonly ResolveAndAuthorizeActionRequest[];
  /** `jti` recibidos por `revokeToken`, en orden. */
  readonly revokedTokens: readonly RevokeTokenRequest[];
  /** `userId` recibidos por `revokeUserTokens`, en orden. */
  readonly revokedUsers: readonly RevokeUserTokensRequest[];
  readonly reloadCount: number;
  readonly closed: boolean;
}

export const createFakeCacheClient = (): FakeCacheClient => {
  let resolveResult: ResolveAndAuthorizeActionResponse | Error = {
    allowed: true,
    subsistema: 'Security',
    clase: 'Perfil',
    metodo: 'miPerfil',
    reason: Reason.OK,
  };
  const resolveCalls: ResolveAndAuthorizeActionRequest[] = [];
  const revokedTokens: RevokeTokenRequest[] = [];
  const revokedUsers: RevokeUserTokensRequest[] = [];
  let reloadCount = 0;
  let closed = false;
  let revokeError: Error | undefined;

  return {
    resolveAndAuthorize: async (input) => {
      resolveCalls.push(input);
      if (resolveResult instanceof Error) throw resolveResult;
      return resolveResult;
    },
    revokeToken: async (input) => {
      revokedTokens.push(input);
      if (revokeError !== undefined) throw revokeError;
      return { ok: true };
    },
    revokeUserTokens: async (input) => {
      revokedUsers.push(input);
      return { ok: true };
    },
    reloadPermissions: async () => {
      reloadCount += 1;
      return { ok: true, actionCount: 0, permissionCount: 0 };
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
    failRevoke: (error = new Error('cache-service no disponible')) => {
      revokeError = error ?? undefined;
    },
    resolveCalls,
    revokedTokens,
    revokedUsers,
    get reloadCount() {
      return reloadCount;
    },
    get closed() {
      return closed;
    },
  };
};

/** Instante actual en segundos Unix (para sembrar `iat` en las pruebas). */
export { nowSeconds };

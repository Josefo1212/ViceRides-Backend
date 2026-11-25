import * as grpc from '@grpc/grpc-js';
import type { CacheStore } from '../cache/CacheStore.js';
import type { Logger } from '../lib/logger.js';
import { resolveAndAuthorize, type AuthorizationReason } from '../services/AuthorizationService.js';
import type { CacheRefresher } from '../services/CacheRefresher.js';
import { isWriteAuthorized } from './credential.js';
import {
  Reason,
  type Ack,
  type ReloadPermissionsRequest,
  type ReloadPermissionsResponse,
  type ResolveAndAuthorizeActionRequest,
  type ResolveAndAuthorizeActionResponse,
  type RevokeTokenRequest,
  type RevokeUserTokensRequest,
} from './proto.js';

export interface HandlerDeps {
  readonly store: CacheStore;
  readonly refresher: CacheRefresher;
  readonly adminToken: string;
  readonly logger: Logger;
}

// Tipo (no interfaz) para que sea asignable a la firma con índice de
// `grpc.UntypedServiceImplementation` al registrarlo con `server.addService`.
export type CacheHandlers = {
  ResolveAndAuthorizeAction: grpc.handleUnaryCall<
    ResolveAndAuthorizeActionRequest,
    ResolveAndAuthorizeActionResponse
  >;
  RevokeToken: grpc.handleUnaryCall<RevokeTokenRequest, Ack>;
  RevokeUserTokens: grpc.handleUnaryCall<RevokeUserTokensRequest, Ack>;
  ReloadPermissions: grpc.handleUnaryCall<ReloadPermissionsRequest, ReloadPermissionsResponse>;
};

const REASON_TO_PROTO: Record<AuthorizationReason, Reason> = {
  OK: Reason.OK,
  REVOKED: Reason.REVOKED,
  FORBIDDEN: Reason.FORBIDDEN,
  UNKNOWN_ACTION: Reason.UNKNOWN_ACTION,
};

const isBlank = (value: string): boolean => value.trim() === '';

/**
 * Handlers finos de los cuatro RPC: validan la entrada, aplican la credencial
 * interna en los de escritura, delegan en el servicio y mapean al proto. Los
 * mensajes de error son genéricos y nunca exponen detalle ni la credencial
 * (FR-013, AC-012).
 */
export const createHandlers = (deps: HandlerDeps): CacheHandlers => {
  const rejectInvalid = <Res>(callback: grpc.sendUnaryData<Res>): void => {
    callback({ code: grpc.status.INVALID_ARGUMENT, message: 'invalid argument' });
  };

  const rejectWrite = <Res>(
    call: grpc.ServerUnaryCall<unknown, Res>,
    callback: grpc.sendUnaryData<Res>,
  ): void => {
    deps.logger.warn({ rpc: call.getPath() }, 'escritura sin credencial válida');
    callback({ code: grpc.status.UNAUTHENTICATED, message: 'unauthenticated' });
  };

  const reloadAndRespond = async (
    callback: grpc.sendUnaryData<ReloadPermissionsResponse>,
  ): Promise<void> => {
    try {
      const snapshot = await deps.refresher.reload();
      callback(null, {
        ok: true,
        actionCount: snapshot.actionMap.size,
        permissionCount: snapshot.permissionMethodMap.size,
      });
    } catch (error) {
      deps.logger.error({ err: error }, 'fallo al recargar el RBAC por RPC');
      callback({ code: grpc.status.INTERNAL, message: 'internal error' });
    }
  };

  return {
    ResolveAndAuthorizeAction: (call, callback) => {
      const { jti, userId, iat, perfilIds, action } = call.request;
      if (isBlank(jti) || isBlank(userId) || isBlank(action) || iat <= 0) {
        rejectInvalid(callback);
        return;
      }
      const result = resolveAndAuthorize(deps.store, { jti, userId, iat, perfilIds, action });
      callback(null, {
        allowed: result.allowed,
        subsistema: result.subsistema,
        clase: result.clase,
        metodo: result.metodo,
        reason: REASON_TO_PROTO[result.reason],
      });
    },

    RevokeToken: (call, callback) => {
      if (!isWriteAuthorized(call.metadata, deps.adminToken)) return rejectWrite(call, callback);
      const { jti, expiresAt } = call.request;
      if (isBlank(jti) || expiresAt <= 0) return rejectInvalid(callback);
      deps.store.revokeToken(jti, expiresAt * 1000);
      callback(null, { ok: true });
    },

    RevokeUserTokens: (call, callback) => {
      if (!isWriteAuthorized(call.metadata, deps.adminToken)) return rejectWrite(call, callback);
      const { userId, since } = call.request;
      if (isBlank(userId) || since <= 0) return rejectInvalid(callback);
      deps.store.revokeUser(userId, since * 1000);
      callback(null, { ok: true });
    },

    ReloadPermissions: (call, callback) => {
      if (!isWriteAuthorized(call.metadata, deps.adminToken)) return rejectWrite(call, callback);
      void reloadAndRespond(callback);
    },
  };
};

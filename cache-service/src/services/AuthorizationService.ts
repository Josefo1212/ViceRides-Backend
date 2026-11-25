import type { CacheStore } from '../cache/CacheStore.js';
import { permissionKey } from './PermissionKeyService.js';

/** Resultado de negocio de la resolución (se mapea al enum del proto en el handler). */
export type AuthorizationReason = 'OK' | 'REVOKED' | 'FORBIDDEN' | 'UNKNOWN_ACTION';

export interface AuthorizationResult {
  readonly allowed: boolean;
  readonly subsistema: string;
  readonly clase: string;
  readonly metodo: string;
  readonly reason: AuthorizationReason;
}

export interface ResolveInput {
  readonly jti: string;
  readonly userId: string;
  readonly iat: number;
  readonly perfilIds: readonly number[];
  readonly action: string;
}

const REVOKED: AuthorizationResult = Object.freeze({
  allowed: false,
  subsistema: '',
  clase: '',
  metodo: '',
  reason: 'REVOKED',
});

const UNKNOWN_ACTION: AuthorizationResult = Object.freeze({
  allowed: false,
  subsistema: '',
  clase: '',
  metodo: '',
  reason: 'UNKNOWN_ACTION',
});

/**
 * Resuelve y autoriza una `action` (Art. 3.3): revocaciones, traducción por el
 * `ActionMap` y permiso por perfil, con deny by default. Pura y sin dependencia
 * de gRPC (NFR-002). Precedencia: `REVOKED` → `UNKNOWN_ACTION` → `FORBIDDEN` → `OK`.
 */
export const resolveAndAuthorize = (
  store: CacheStore,
  input: ResolveInput,
): AuthorizationResult => {
  // 1) Revocaciones (FR-005): jti, usuario y tokens previos al arranque. La
  // comparación es en segundos porque el `iat` del JWT tiene resolución de
  // segundo (un token emitido en el mismo segundo del arranque no es "anterior").
  const startSeconds = Math.floor(store.startTime / 1000);
  if (store.isTokenRevoked(input.jti)) return REVOKED;
  if (input.iat < startSeconds) return REVOKED;
  const since = store.userRevokedSince(input.userId);
  if (since !== undefined && input.iat < Math.floor(since / 1000)) return REVOKED;

  // 2) Traducción de la action (FR-004): la ubicación solo sale del ActionMap.
  const descriptor = store.actionMap.get(input.action);
  if (descriptor === undefined) return UNKNOWN_ACTION;

  // 3) Permiso por alguno de los perfiles (deny by default, Art. 3.3).
  const { subsistema, clase, metodo } = descriptor;
  const allowed = input.perfilIds.some((perfilId) =>
    store.permissionMethodMap.has(permissionKey(subsistema, clase, metodo, perfilId)),
  );

  return { allowed, subsistema, clase, metodo, reason: allowed ? 'OK' : 'FORBIDDEN' };
};

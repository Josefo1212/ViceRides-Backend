import type { ActionDescriptor, CacheSnapshot } from './loader.js';

/** *Snapshot* inicial vacío (el servicio no está listo hasta la primera carga). */
const EMPTY_SNAPSHOT: CacheSnapshot = Object.freeze({
  actionMap: new Map<string, ActionDescriptor>(),
  permissionMethodMap: new Map<string, true>(),
});

/**
 * Almacén en RAM de `cache-service` (Art. 1.4).
 *
 * El RBAC vive en un `CacheSnapshot` **inmutable** que se sustituye por
 * **una sola asignación de referencia** (`replace`): quien lee con `snapshot()`
 * observa el *snapshot* anterior completo o el nuevo completo, nunca uno a medio
 * construir (FR-008). Las revocaciones son estructuras aparte, sin superficie
 * externa en 030 (se pueblan por RPC en 031).
 */
export class CacheStore {
  private current: CacheSnapshot = EMPTY_SNAPSHOT;
  private loadedAt = 0;
  private readonly startedAt = Date.now();
  private readonly revokedTokens = new Map<string, number>();
  private readonly revokedUsers = new Map<string, number>();

  /** Vista RBAC actual, leída de una sola vez (coherencia action ↔ permiso). */
  snapshot(): CacheSnapshot {
    return this.current;
  }

  /** Sustituye la vista RBAC por referencia (cambio atómico, FR-008). */
  replace(next: CacheSnapshot): void {
    this.current = next;
    this.loadedAt = Date.now();
  }

  /** `true` cuando ya hubo al menos una carga completa (FR-009). */
  get isReady(): boolean {
    return this.loadedAt > 0;
  }

  /** Marca de arranque del proceso (ms); la usa el rechazo por `iat` en 031. */
  get startTime(): number {
    return this.startedAt;
  }

  /** Marca de la última carga completa (ms); `0` si aún no hay ninguna. */
  get readyTime(): number {
    return this.loadedAt;
  }

  get actionMap(): ReadonlyMap<string, ActionDescriptor> {
    return this.current.actionMap;
  }

  get permissionMethodMap(): ReadonlyMap<string, true> {
    return this.current.permissionMethodMap;
  }

  /** `jti` → `exp` (ms). Sin superficie externa en 030 (RPC en 031). */
  get revokedTokensSet(): ReadonlyMap<string, number> {
    return this.revokedTokens;
  }

  /** `userId` → `since` (ms). Sin superficie externa en 030 (RPC en 031). */
  get revokedUsersMap(): ReadonlyMap<string, number> {
    return this.revokedUsers;
  }

  /** Marca un `jti` como revocado hasta su expiración (podando los ya expirados). */
  revokeToken(jti: string, expiresAt: number): void {
    this.pruneRevokedTokens();
    this.revokedTokens.set(jti, expiresAt);
  }

  /** `true` si el `jti` sigue revocado (los expirados se descartan). */
  isTokenRevoked(jti: string): boolean {
    const expiresAt = this.revokedTokens.get(jti);
    if (expiresAt === undefined) return false;
    if (expiresAt <= Date.now()) {
      this.revokedTokens.delete(jti);
      return false;
    }
    return true;
  }

  /** Revoca todos los tokens de un usuario emitidos antes de `since` (conserva el mayor). */
  revokeUser(userId: string, since: number): void {
    const current = this.revokedUsers.get(userId);
    if (current === undefined || since > current) {
      this.revokedUsers.set(userId, since);
    }
  }

  /** `since` de revocación del usuario, o `undefined` si no está revocado. */
  userRevokedSince(userId: string): number | undefined {
    return this.revokedUsers.get(userId);
  }

  private pruneRevokedTokens(): void {
    const now = Date.now();
    for (const [jti, expiresAt] of this.revokedTokens) {
      if (expiresAt <= now) this.revokedTokens.delete(jti);
    }
  }
}

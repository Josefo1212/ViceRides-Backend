/**
 * Puerto de invalidación hacia `cache-service` (spec 006, `data-model.md` §7).
 *
 * Vive en `lib/` (transversal, importable por cualquier capa) para que los BO
 * llamen `notifyInvalidation(...)` sin importar `grpc/` (Art. 5.2). `app.ts`
 * (composition root) registra el adaptador que envuelve al `CacheClient`. Sin
 * puerto cableado (pruebas unitarias), es un no-op.
 */
export type Invalidation =
  { readonly kind: 'permissions' } | { readonly kind: 'user-tokens'; readonly userId: string };

export interface InvalidationPort {
  reloadPermissions(): Promise<void>;
  revokeUserTokens(userId: string): Promise<void>;
}

let port: InvalidationPort | undefined;

/** Registra (o limpia) el adaptador. Proceso-global: lo cablea `app.ts`. */
export const setInvalidationPort = (next: InvalidationPort | undefined): void => {
  port = next;
};

/**
 * Notifica una invalidación **post-commit** y **best-effort**: sin puerto es un
 * no-op y un fallo del puerto no rompe la operación (el adaptador ya lo
 * registra). Nunca recibe ni registra el token ni la credencial.
 */
export const notifyInvalidation = async (invalidation: Invalidation): Promise<void> => {
  if (port === undefined) return;
  try {
    if (invalidation.kind === 'permissions') {
      await port.reloadPermissions();
    } else {
      await port.revokeUserTokens(invalidation.userId);
    }
  } catch {
    // El adaptador (`app.ts`) ya registra el fallo; aquí se traga para no romper.
  }
};

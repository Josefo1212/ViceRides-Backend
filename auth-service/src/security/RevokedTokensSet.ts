/**
 * Conjunto en RAM de `jti` revocados (FR-010, Art. 1.4).
 *
 * Estado de una sola réplica y sin I/O: `logout` añade el `jti` del access
 * token y `004` lo consulta en el middleware `verifyJwt`. Los `jti` se podan al
 * expirar (vida corta del access token) para acotar la memoria.
 */
export interface RevokedTokensSet {
  /** Marca un `jti` como revocado hasta su expiración. */
  add(jti: string, expiraEn: Date): void;
  /** Indica si un `jti` sigue revocado. */
  has(jti: string): boolean;
  /** Elimina los `jti` ya expirados (por defecto, hasta `ahora`). */
  prune(ahora?: Date): void;
  /** Número de `jti` revocados vivos. */
  readonly size: number;
}

export const createRevokedTokensSet = (): RevokedTokensSet => {
  const revocados = new Map<string, number>();

  const prune = (ahora: number = Date.now()): void => {
    for (const [jti, expiraEn] of revocados) {
      if (expiraEn <= ahora) revocados.delete(jti);
    }
  };

  return {
    add: (jti, expiraEn) => {
      prune();
      revocados.set(jti, expiraEn.getTime());
    },
    has: (jti) => revocados.has(jti),
    prune: (ahora) => prune(ahora?.getTime()),
    get size() {
      return revocados.size;
    },
  };
};

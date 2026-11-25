import type { Database } from '../../../src/database/Database.js';

/** Fila de `auditoria` tal como la devuelve `pg` (columnas en `snake_case`). */
export interface FilaAuditoria {
  readonly id: string;
  readonly evento: string;
  readonly resultado: string;
  readonly usuario_id: string | null;
  readonly actor_hash: string | null;
  readonly accion: string | null;
  readonly motivo: string | null;
  readonly objetivo_usuario_id: string | null;
  readonly objetivo_perfil_id: number | null;
  readonly ip: string | null;
  readonly request_id: string | null;
  readonly created_at: Date;
}

const COLUMNAS = `id, evento, resultado, usuario_id, actor_hash, accion, motivo,
  objetivo_usuario_id, objetivo_perfil_id, ip, request_id, created_at`;

/** Filas de auditoría de una petición correlacionada por `x-request-id`. */
export const filasDeAuditoria = async (
  db: Database,
  requestId: string,
): Promise<FilaAuditoria[]> => {
  const resultado = await db.query<FilaAuditoria>(
    `SELECT ${COLUMNAS} FROM auditoria WHERE request_id = $1 ORDER BY created_at, evento`,
    [requestId],
  );
  return resultado.rows;
};

/**
 * Espera hasta que la petición deje al menos `minimo` filas. La persistencia es
 * best-effort y asíncrona (FR-006, FR-017): el `INSERT` puede completarse después
 * de la respuesta HTTP, así que se sondea la tabla en vez de asumir orden.
 */
export const esperarFilasDeAuditoria = async (
  db: Database,
  requestId: string,
  minimo = 1,
  timeoutMs = 5_000,
): Promise<FilaAuditoria[]> => {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const filas = await filasDeAuditoria(db, requestId);
    if (filas.length >= minimo || Date.now() >= deadline) return filas;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
};

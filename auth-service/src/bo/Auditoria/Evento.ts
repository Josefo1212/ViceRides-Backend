import { fileURLToPath } from 'node:url';
import type { AuditEvent } from '../../lib/audit.js';
import type { Database } from '../../database/Database.js';
import { bind, loadQueryCatalog, type QueryCatalog, type QueryDefinition } from './loader.js';

/**
 * Catálogo del subsistema, cargado una sola vez al importar el módulo. En el
 * build, `scripts/copy-assets.mjs` copia el `queries.yaml` a `dist/` con la
 * misma ruta relativa.
 */
const QUERIES: QueryCatalog = loadQueryCatalog(
  fileURLToPath(new URL('./queries.yaml', import.meta.url)),
);

/** Obtiene la definición de una consulta del catálogo o falla si falta. */
const requireQuery = (name: string): QueryDefinition => {
  const definition = QUERIES[name];
  if (definition === undefined) {
    throw new Error(`Consulta "${name}" ausente del catálogo de Auditoria`);
  }
  return definition;
};

/** `x-request-id` cabe en `varchar(64)`: se trunca por seguridad. */
const LIMITE_REQUEST_ID = 64;

/**
 * BO append-only del subsistema Auditoria: persiste eventos de seguridad con
 * una **única** sentencia `INSERT` (Art. 2.4). No es reflejable por `/execute`
 * (no tiene `metodo`), así que se construye con `(db)` y no recibe contexto de
 * usuario (Art. 4.5). Traduce el evento de dominio a columnas (Art. 4.4) y
 * nunca guarda secretos ni PII en claro (FR-005).
 */
export class Evento {
  private readonly db: Database;

  constructor(db: Database) {
    this.db = db;
  }

  /** Persiste un evento de auditoría. Append-only: nunca actualiza ni borra. */
  async registrar(event: AuditEvent): Promise<void> {
    const query = requireQuery('InsertarEvento');
    await this.db.query(
      query.sql,
      bind(query, {
        evento: event.event,
        resultado: event.outcome,
        usuarioId: event.userId ?? null,
        actorHash: event.identifierHash ?? null,
        accion: event.action ?? null,
        motivo: event.reason ?? null,
        objetivoUsuarioId: event.targetUserId ?? null,
        objetivoPerfilId: event.profileId ?? null,
        ip: event.ip ?? null,
        requestId: event.requestId.slice(0, LIMITE_REQUEST_ID),
      }),
    );
  }
}

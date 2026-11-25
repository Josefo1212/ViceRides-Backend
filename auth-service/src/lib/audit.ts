import type { Logger } from './logger.js';

/**
 * Puerto de auditoría transversal (spec 008, `data-model.md` §6).
 *
 * Vive en `lib/` (importable por cualquier capa) para que los BO, la ruta y el
 * middleware emitan eventos sin acoplarse entre sí (Art. 5.2). `app.ts`
 * (composition root) registra el adaptador que envuelve al BO `Auditoria`. Sin
 * puerto cableado (pruebas unitarias) es un no-op.
 *
 * Nunca transporta secretos: ni contraseñas, ni tokens, ni hashes de token, ni
 * claves, ni el email/identificador en claro (FR-005).
 */
export type AuditOutcome = 'success' | 'failure';

export type AuditEventName =
  | 'AUTH_REGISTER'
  | 'AUTH_LOGIN'
  | 'AUTH_LOGIN_FAILED'
  | 'AUTH_LOCKOUT_APPLIED'
  | 'AUTH_ACCOUNT_LOCKED'
  | 'AUTH_ACCOUNT_DISABLED'
  | 'AUTH_LOGOUT'
  | 'AUTH_REFRESH'
  | 'AUTH_REFRESH_REUSE'
  | 'RBAC_DENIED'
  | 'RBAC_EXECUTE';

/** Evento de auditoría en términos de dominio (se traduce a columnas en el BO). */
export interface AuditEvent {
  readonly event: AuditEventName;
  readonly outcome: AuditOutcome;
  readonly requestId: string;
  /** Actor autenticado (ausente en un login fallido sin usuario resuelto). */
  readonly userId?: string;
  /** SHA-256 hex del identificador (solo `AUTH_LOGIN_FAILED`). */
  readonly identifierHash?: string;
  /** `action` RBAC (`RBAC_*`). */
  readonly action?: string;
  /** `reason`/`code` estable (`REVOKED`, `FORBIDDEN`, …). */
  readonly reason?: string;
  /** Usuario objetivo de una acción administrativa. */
  readonly targetUserId?: string;
  /** Perfil objetivo de una acción administrativa. */
  readonly profileId?: number;
  /** IP real del cliente (IPv4/IPv6). */
  readonly ip?: string;
}

/** Puerto que consume el resto del código (implementado por `createAuditPort`). */
export interface AuditPort {
  record(event: AuditEvent): void;
}

/** Sumidero de persistencia (lo implementa el BO `Auditoria.Evento`). */
export interface AuditSink {
  registrar(event: AuditEvent): Promise<void>;
}

/**
 * Línea de log del evento: `audit: true` más los campos **definidos** (nunca
 * `undefined`, para no ensuciar el JSON de pino).
 */
export const auditLine = (event: AuditEvent): Record<string, unknown> => {
  const line: Record<string, unknown> = { audit: true };
  for (const [key, value] of Object.entries(event)) {
    if (value !== undefined) line[key] = value;
  }
  return line;
};

let port: AuditPort | undefined;

/** Registra (o limpia) el adaptador. Proceso-global: lo cablea `app.ts`. */
export const setAuditPort = (next: AuditPort | undefined): void => {
  port = next;
};

/**
 * Emite un evento **best-effort**: sin puerto es un no-op y un fallo del puerto
 * no propaga (el adaptador ya lo registra). No comparte la transacción de
 * negocio (FR-017).
 */
export const audit = (event: AuditEvent): void => {
  if (port === undefined) return;
  try {
    port.record(event);
  } catch {
    // Best-effort (FR-006): nunca rompe la operación por un fallo de auditoría.
  }
};

/**
 * Adaptador: registra la línea en pino y persiste con el *sink* de forma
 * asíncrona y best-effort. No importa `bo/` (recibe un `AuditSink`), lo que
 * mantiene `lib/` libre de dependencias de capa superior y permite probarlo con
 * un sumidero falso.
 */
export const createAuditPort = (deps: { logger: Logger; sink: AuditSink }): AuditPort => ({
  record: (event) => {
    deps.logger.info(auditLine(event), 'evento de auditoría');
    void deps.sink.registrar(event).catch((error: unknown) => {
      deps.logger.error(
        { err: error, event: event.event },
        'no se pudo persistir el evento de auditoría',
      );
    });
  },
});

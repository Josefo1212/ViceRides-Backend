import { randomUUID } from 'node:crypto';

/**
 * Patrón de un `x-request-id` aceptable: 1–64 caracteres de un alfabeto seguro.
 * Evita inyección de logs (saltos de línea) y que el `request_id` exceda el
 * `varchar(64)` de `auditoria` (FR-013, control #8 del checklist de seguridad).
 */
const REQUEST_ID_PATTERN = /^[A-Za-z0-9._:-]{1,64}$/;

/**
 * Resuelve el identificador de correlación: acepta el `x-request-id` entrante si
 * cumple el patrón; si falta o es inválido, genera un uuid nuevo.
 */
export const resolveRequestId = (incoming: string | undefined): string =>
  incoming !== undefined && REQUEST_ID_PATTERN.test(incoming) ? incoming : randomUUID();

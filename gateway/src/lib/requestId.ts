import { randomUUID } from 'node:crypto';

/** Mismo alfabeto seguro que usa Nginx (Spec 001, FR-010). */
const REQUEST_ID_PATTERN = /^[A-Za-z0-9._-]{1,128}$/;

/** Acepta el id entrante solo si es seguro; si no, genera un UUID. */
export const resolveRequestId = (incoming: string | string[] | undefined): string => {
  const valor = Array.isArray(incoming) ? incoming[0] : incoming;
  return valor !== undefined && REQUEST_ID_PATTERN.test(valor) ? valor : randomUUID();
};

import type { Logger } from './logger.js';

/**
 * Registro best-effort de los BO (constructor `(db, userContext)`, Art. 4.5):
 * el composition root cablea el logger y los BO avisan sin depender de
 * `routes/`, `ws/` ni del `request` (Art. 5.2). Nunca incluye tokens.
 */
let logger: Logger | undefined;

/** Cablea (o limpia) el logger de los BO. */
export const setBoLogger = (next: Logger | undefined): void => {
  logger = next;
};

/** Aviso operativo (`warn`) con `requestId` para correlacionar la petición. */
export const boWarn = (mensaje: string, campos: Record<string, unknown> = {}): void => {
  logger?.warn(campos, mensaje);
};

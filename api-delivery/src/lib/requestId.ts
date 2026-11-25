import { randomUUID } from 'node:crypto';

/** Alfabeto seguro del `x-request-id`: evita inyección de logs. */
const REQUEST_ID_PATTERN = /^[A-Za-z0-9._:-]{1,64}$/;

/** Acepta el `x-request-id` entrante si es seguro; si no, genera un uuid. */
export const resolveRequestId = (incoming: string | undefined): string =>
  incoming !== undefined && REQUEST_ID_PATTERN.test(incoming) ? incoming : randomUUID();

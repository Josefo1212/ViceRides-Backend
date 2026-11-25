/** Códigos de error estables expuestos al cliente (nunca detalle interno). */
export type ErrorCode = 'CACHE_NOT_READY' | 'NOT_FOUND' | 'INTERNAL_ERROR';

const STATUS_BY_CODE: Record<ErrorCode, number> = {
  CACHE_NOT_READY: 503,
  NOT_FOUND: 404,
  INTERNAL_ERROR: 500,
};

const TITLES: Record<ErrorCode, string> = {
  CACHE_NOT_READY: 'Service Unavailable',
  NOT_FOUND: 'Not Found',
  INTERNAL_ERROR: 'Internal Server Error',
};

/** Cuerpo `application/problem+json` (RFC 9457). */
export interface ProblemDetails {
  type: string;
  title: string;
  status: number;
  code: ErrorCode;
  detail?: string;
  instance?: string;
}

/** Construye un cuerpo `problem+json` a partir de un `code` estable (AC-011). */
export const problem = (code: ErrorCode, instance?: string): ProblemDetails => ({
  type: 'about:blank',
  title: TITLES[code],
  status: STATUS_BY_CODE[code],
  code,
  ...(instance !== undefined ? { instance } : {}),
});

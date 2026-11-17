import type { ErrorCode, ErrorNegocio } from '../errors/ErrorNegocio.js';

/** Cuerpo `application/problem+json` (RFC 9457). */
export interface ProblemDetails {
  type: string;
  title: string;
  status: number;
  code: ErrorCode;
  detail?: string;
  instance?: string;
}

const TITLES: Record<ErrorCode, string> = {
  BAD_REQUEST: 'Bad Request',
  UNAUTHORIZED: 'Unauthorized',
  FORBIDDEN: 'Forbidden',
  NOT_FOUND: 'Not Found',
  CONFLICT: 'Conflict',
  INTERNAL_ERROR: 'Internal Server Error',
  SERVICE_UNAVAILABLE: 'Service Unavailable',
};

/** Traduce un `ErrorNegocio` a un cuerpo `problem+json` sin filtrar detalles internos. */
export const problemFromError = (error: ErrorNegocio, instance?: string): ProblemDetails => ({
  type: 'about:blank',
  title: TITLES[error.code],
  status: error.status,
  code: error.code,
  ...(error.expose && error.message.length > 0 ? { detail: error.message } : {}),
  ...(instance !== undefined ? { instance } : {}),
});

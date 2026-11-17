/** Códigos de error estables expuestos al cliente (nunca detalle interno). */
export type ErrorCode =
  | 'BAD_REQUEST'
  | 'UNAUTHORIZED'
  | 'FORBIDDEN'
  | 'NOT_FOUND'
  | 'CONFLICT'
  | 'INTERNAL_ERROR'
  | 'SERVICE_UNAVAILABLE';

const STATUS_BY_CODE: Record<ErrorCode, number> = {
  BAD_REQUEST: 400,
  UNAUTHORIZED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  CONFLICT: 409,
  INTERNAL_ERROR: 500,
  SERVICE_UNAVAILABLE: 503,
};

/**
 * Error de dominio. Los BO lanzan `ErrorNegocio`; el manejador de errores de
 * `app.ts` lo traduce a `application/problem+json` (RFC 9457).
 */
export class ErrorNegocio extends Error {
  readonly code: ErrorCode;
  readonly status: number;
  /** Si es `false`, el mensaje no se envía al cliente. */
  readonly expose: boolean;

  constructor(code: ErrorCode, message: string, options?: { expose?: boolean }) {
    super(message);
    this.name = 'ErrorNegocio';
    this.code = code;
    this.status = STATUS_BY_CODE[code];
    this.expose = options?.expose ?? true;
  }

  static badRequest(message = 'Solicitud inválida'): ErrorNegocio {
    return new ErrorNegocio('BAD_REQUEST', message);
  }

  static notFound(message = 'Recurso no encontrado'): ErrorNegocio {
    return new ErrorNegocio('NOT_FOUND', message);
  }

  static serviceUnavailable(message = 'Servicio no disponible'): ErrorNegocio {
    return new ErrorNegocio('SERVICE_UNAVAILABLE', message);
  }
}

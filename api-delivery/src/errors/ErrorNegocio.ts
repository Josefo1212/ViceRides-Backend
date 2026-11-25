/** Códigos de error estables expuestos al cliente (nunca detalle interno). */
export type ErrorCode =
  | 'BAD_REQUEST'
  | 'AUTH_TOKEN_INVALID'
  | 'FORBIDDEN'
  | 'VALIDATION_ERROR'
  | 'CACHE_UNAVAILABLE'
  | 'SERVICE_NOT_READY'
  | 'INTERNAL_ERROR';

const STATUS_BY_CODE: Record<ErrorCode, number> = {
  BAD_REQUEST: 400,
  AUTH_TOKEN_INVALID: 401,
  FORBIDDEN: 403,
  VALIDATION_ERROR: 400,
  CACHE_UNAVAILABLE: 503,
  SERVICE_NOT_READY: 503,
  INTERNAL_ERROR: 500,
};

/** Error de dominio: los BO y middlewares lo traducen a `problem+json`. */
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

  /** Access token ausente, mal formado, expirado o revocado. */
  static tokenInvalid(): ErrorNegocio {
    return new ErrorNegocio('AUTH_TOKEN_INVALID', 'Token de acceso inválido o expirado');
  }

  /** Sin permiso para la `action` o `action` desconocida (deny by default). */
  static forbidden(message = 'No autorizado para esta acción'): ErrorNegocio {
    return new ErrorNegocio('FORBIDDEN', message);
  }

  static validation(message = 'Datos inválidos'): ErrorNegocio {
    return new ErrorNegocio('VALIDATION_ERROR', message);
  }

  /** `cache-service` no responde: falla cerrado. */
  static cacheUnavailable(): ErrorNegocio {
    return new ErrorNegocio('CACHE_UNAVAILABLE', 'Servicio de autorización no disponible');
  }

  static serviceNotReady(): ErrorNegocio {
    return new ErrorNegocio('SERVICE_NOT_READY', 'Servicio no listo');
  }

  /** Error genérico: sin detalles internos en la respuesta. */
  static internal(message = 'Error interno'): ErrorNegocio {
    return new ErrorNegocio('INTERNAL_ERROR', message, { expose: false });
  }
}

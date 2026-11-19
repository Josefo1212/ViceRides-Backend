/** Códigos de error estables expuestos al cliente (nunca detalle interno). */
export type ErrorCode =
  | 'BAD_REQUEST'
  | 'UNAUTHORIZED'
  | 'FORBIDDEN'
  | 'NOT_FOUND'
  | 'CONFLICT'
  | 'INTERNAL_ERROR'
  | 'SERVICE_UNAVAILABLE'
  | 'VALIDATION_ERROR'
  | 'AUTH_DUPLICATE'
  | 'AUTH_INVALID_CREDENTIALS'
  | 'AUTH_ACCOUNT_DISABLED'
  | 'AUTH_ACCOUNT_LOCKED'
  | 'AUTH_REFRESH_INVALID'
  | 'AUTH_TOKEN_INVALID'
  | 'PAYLOAD_TOO_LARGE';

const STATUS_BY_CODE: Record<ErrorCode, number> = {
  BAD_REQUEST: 400,
  UNAUTHORIZED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  CONFLICT: 409,
  INTERNAL_ERROR: 500,
  SERVICE_UNAVAILABLE: 503,
  VALIDATION_ERROR: 400,
  AUTH_DUPLICATE: 409,
  AUTH_INVALID_CREDENTIALS: 401,
  AUTH_ACCOUNT_DISABLED: 403,
  AUTH_ACCOUNT_LOCKED: 423,
  AUTH_REFRESH_INVALID: 401,
  AUTH_TOKEN_INVALID: 401,
  PAYLOAD_TOO_LARGE: 413,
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

  /** Conflicto de estado: duplicados, perfil protegido, anti-bloqueo (FR-005…FR-013). */
  static conflict(message = 'El recurso entra en conflicto'): ErrorNegocio {
    return new ErrorNegocio('CONFLICT', message);
  }

  static serviceUnavailable(message = 'Servicio no disponible'): ErrorNegocio {
    return new ErrorNegocio('SERVICE_UNAVAILABLE', message);
  }

  static validation(message = 'Datos inválidos'): ErrorNegocio {
    return new ErrorNegocio('VALIDATION_ERROR', message);
  }

  static duplicate(message = 'El recurso ya existe'): ErrorNegocio {
    return new ErrorNegocio('AUTH_DUPLICATE', message);
  }

  /** Mensaje genérico: nunca revela si la cuenta existe (FR-012, AC-010). */
  static invalidCredentials(): ErrorNegocio {
    return new ErrorNegocio('AUTH_INVALID_CREDENTIALS', 'Credenciales inválidas');
  }

  static accountDisabled(): ErrorNegocio {
    return new ErrorNegocio('AUTH_ACCOUNT_DISABLED', 'La cuenta está deshabilitada');
  }

  static accountLocked(): ErrorNegocio {
    return new ErrorNegocio('AUTH_ACCOUNT_LOCKED', 'La cuenta está bloqueada temporalmente');
  }

  /** Refresh ausente, mal formado, expirado, revocado o reutilizado (FR-013). */
  static refreshInvalid(): ErrorNegocio {
    return new ErrorNegocio('AUTH_REFRESH_INVALID', 'Sesión inválida o expirada');
  }

  /** Access token ausente, mal formado, expirado o revocado (FR-005). */
  static tokenInvalid(): ErrorNegocio {
    return new ErrorNegocio('AUTH_TOKEN_INVALID', 'Token de acceso inválido o expirado');
  }

  /** Sin permiso para la `action` o `action` desconocida (deny by default, FR-006). */
  static forbidden(message = 'No autorizado para esta acción'): ErrorNegocio {
    return new ErrorNegocio('FORBIDDEN', message);
  }
}

import { pino, type DestinationStream, type Logger, type LoggerOptions } from 'pino';

export type { Logger };

/**
 * Claves cuyo valor nunca debe aparecer en una traza (FR-007). Se redactan tanto
 * en el nivel raíz (`password`) como anidadas (`user.password`).
 */
const CLAVES_SENSIBLES = [
  'password',
  'token',
  'accessToken',
  'refreshToken',
  'passwordHash',
  'password_hash',
  'tokenHash',
  'token_hash',
  'privateKey',
  'CACHE_ADMIN_TOKEN',
] as const;

/** Rutas de `redact` de pino: cabeceras HTTP + claves sensibles (FR-007). */
const REDACT_PATHS: string[] = [
  'req.headers.authorization',
  'req.headers.cookie',
  'res.headers["set-cookie"]',
  ...CLAVES_SENSIBLES,
  ...CLAVES_SENSIBLES.map((clave) => `*.${clave}`),
];

export interface CreateLoggerOptions {
  readonly level: string;
  readonly serviceName: string;
  /** Sumidero alternativo (pruebas). Por defecto, stdout. */
  readonly destination?: DestinationStream;
}

/**
 * Crea el logger JSON del servicio (pino) con `redact` de secretos (FR-007,
 * FR-008): contraseñas, tokens, hashes de token, claves y la credencial interna
 * salen como `[REDACTED]`.
 */
export const createLogger = (options: CreateLoggerOptions): Logger =>
  pino(
    {
      level: options.level,
      base: { service: options.serviceName },
      timestamp: pino.stdTimeFunctions.isoTime,
      redact: { paths: REDACT_PATHS, censor: '[REDACTED]' },
    } satisfies LoggerOptions,
    options.destination,
  );

import { pino, type DestinationStream, type Logger, type LoggerOptions } from 'pino';

export type { Logger };

/** Claves cuyo valor nunca debe aparecer en una traza (NFR-003). */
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
] as const;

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

/** Logger JSON (pino) con `requestId` y redacción de secretos. */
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

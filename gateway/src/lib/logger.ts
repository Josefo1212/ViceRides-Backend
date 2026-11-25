import pino, { type Logger } from 'pino';

export type { Logger } from 'pino';

type LogLevel = 'fatal' | 'error' | 'warn' | 'info' | 'debug' | 'trace' | 'silent';

/** Logs JSON sin tokens ni claves de idempotencia (NFR-004). */
export const createLogger = (level: LogLevel): Logger =>
  pino({
    level,
    redact: {
      paths: ['authorization', 'req.headers.authorization', 'req.headers.idempotency-key'],
      remove: true,
    },
  });

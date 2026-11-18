import { pino, type Logger, type LoggerOptions } from 'pino';

export type { Logger };

/** Crea el logger JSON del servicio (pino). Nunca registra secretos ni tokens. */
export const createLogger = (options: { level: string; serviceName: string }): Logger =>
  pino({
    level: options.level,
    base: { service: options.serviceName },
    timestamp: pino.stdTimeFunctions.isoTime,
  } satisfies LoggerOptions);

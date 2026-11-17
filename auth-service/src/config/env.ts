import { config as loadDotenv } from 'dotenv';
import { z } from 'zod';

// Carga `.env` (si existe) sin ruido en consola. En producción las variables
// llegan por el entorno y este archivo no pisa lo ya definido.
loadDotenv({ quiet: true });

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  SERVICE_NAME: z.string().min(1).default('auth-service'),
  HOST: z.string().min(1).default('0.0.0.0'),
  PORT: z.coerce.number().int().positive().max(65_535).default(3001),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  DATABASE_URL: z
    .string()
    .min(1)
    .refine((value) => value.startsWith('postgres'), {
      message: 'debe ser una cadena de conexión PostgreSQL (postgres:// o postgresql://)',
    }),
  DB_POOL_MAX: z.coerce.number().int().positive().default(5),
  DB_CONNECTION_TIMEOUT_MS: z.coerce.number().int().positive().default(10_000),
  DB_STATEMENT_TIMEOUT_MS: z.coerce.number().int().positive().default(10_000),
});

/** Configuración tipada del servicio (inmutable una vez validada). */
export type Config = Readonly<z.infer<typeof envSchema>>;

/** Error de configuración. Nunca incluye el valor de las variables. */
export class ConfigError extends Error {
  readonly issues: readonly string[];

  constructor(issues: readonly string[]) {
    super(`Configuración inválida → ${issues.join('; ')}`);
    this.name = 'ConfigError';
    this.issues = issues;
  }
}

/**
 * Valida el entorno **una sola vez** (NFR-006). Lanza `ConfigError` nombrando
 * las variables problemáticas, sin exponer sus valores (AC-002).
 */
export const loadConfig = (env: NodeJS.ProcessEnv = process.env): Config => {
  const parsed = envSchema.safeParse(env);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((issue) => {
      const variable = issue.path.join('.') || '(raíz)';
      return `${variable}: ${issue.message}`;
    });
    throw new ConfigError(issues);
  }
  return Object.freeze(parsed.data);
};

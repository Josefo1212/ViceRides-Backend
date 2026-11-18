import { config as loadDotenv } from 'dotenv';
import { z } from 'zod';

// Carga `.env` (si existe) sin ruido en consola. En producción las variables
// llegan por el entorno y este archivo no pisa lo ya definido.
loadDotenv({ quiet: true });

/**
 * Cadena opcional: un valor vacío o en blanco se trata como ausente (para que
 * `CACHE_ADMIN_TOKEN=` en el `.env` no rompa el arranque de 030).
 */
const optionalString = () =>
  z.preprocess(
    (value) => (typeof value === 'string' && value.trim() === '' ? undefined : value),
    z.string().min(1).optional(),
  );

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  SERVICE_NAME: z.string().min(1).default('cache-service'),
  HOST: z.string().min(1).default('0.0.0.0'),
  PORT: z.coerce.number().int().positive().max(65_535).default(3004),
  GRPC_PORT: z.coerce.number().int().positive().max(65_535).default(50_052),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),

  // Conexión a Neon en SOLO LECTURA (Art. 1.3). Endpoint *pooled*, sslmode=require.
  DATABASE_URL: z
    .string()
    .min(1)
    .refine((value) => value.startsWith('postgres'), {
      message: 'debe ser una cadena de conexión PostgreSQL (postgres:// o postgresql://)',
    }),
  DB_POOL_MAX: z.coerce.number().int().positive().default(5),
  DB_CONNECTION_TIMEOUT_MS: z.coerce.number().int().positive().default(10_000),
  DB_STATEMENT_TIMEOUT_MS: z.coerce.number().int().positive().default(10_000),

  // Recarga periódica del RBAC (FR-010). 0 desactiva la recarga.
  CACHE_REFRESH_SECONDS: z.coerce.number().int().min(0).default(300),

  // Credencial interna de escritura (Art. 3.7). Opcional en 030; obligatoria en 031.
  CACHE_ADMIN_TOKEN: optionalString(),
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
 * Valida el entorno **una sola vez** (NFR-001). Lanza `ConfigError` nombrando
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

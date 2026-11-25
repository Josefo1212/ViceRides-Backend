import { config as loadDotenv } from 'dotenv';
import { z } from 'zod';

// Carga `.env` (si existe) sin ruido en consola. En producción las variables
// llegan por el entorno y este archivo no pisa lo ya definido.
loadDotenv({ quiet: true });

/** Dirección `host:puerto` de un servicio interno (gRPC). */
const address = (fallback: string) =>
  z
    .string()
    .regex(/^[^:\s]+:\d{1,5}$/, 'debe ser host:puerto')
    .default(fallback);

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  SERVICE_NAME: z.string().min(1).default('api-viajes'),
  HOST: z.string().min(1).default('0.0.0.0'),
  PORT: z.coerce.number().int().positive().max(65_535).default(3002),
  GRPC_PORT: z.coerce.number().int().positive().max(65_535).default(50053),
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

  // --- Clientes gRPC internos (Art. 1.2): solo lectura, sin credencial ---
  CACHE_GRPC_ADDRESS: address('127.0.0.1:50052'),
  CACHE_GRPC_TIMEOUT_MS: z.coerce.number().int().positive().default(2000),
  AUTH_GRPC_ADDRESS: address('127.0.0.1:50051'),
  AUTH_GRPC_TIMEOUT_MS: z.coerce.number().int().positive().default(2000),

  // --- Verificación del access token (Art. 3.2): sin par de claves propio ---
  JWT_ALG: z.literal('EdDSA').default('EdDSA'),
  JWT_ISSUER: z.string().min(1).default('viceRides-auth'),
  JWT_AUDIENCE: z.string().min(1).default('viceRides'),

  // --- Endurecimiento HTTP (Art. 3.5) ---
  HTTP_BODY_LIMIT_BYTES: z.coerce.number().int().positive().default(65_536),
  HTTP_REQUEST_TIMEOUT_MS: z.coerce.number().int().positive().default(30_000),
  HTTP_CONNECTION_TIMEOUT_MS: z.coerce.number().int().positive().default(60_000),
  HTTP_KEEPALIVE_TIMEOUT_MS: z.coerce.number().int().positive().default(72_000),
  HTTP_MAX_PARAM_LENGTH: z.coerce.number().int().positive().default(100),
  // El gateway va delante (Art. 1.2): por defecto se confía en X-Forwarded-For.
  HTTP_TRUST_PROXY: z
    .enum(['true', 'false'])
    .default('true')
    .transform((value) => value === 'true'),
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
 * Valida el entorno **una sola vez**. Lanza `ConfigError` nombrando las variables
 * problemáticas, sin exponer sus valores (FR-002).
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

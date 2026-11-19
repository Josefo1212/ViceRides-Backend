import { config as loadDotenv } from 'dotenv';
import { z } from 'zod';

// Carga `.env` (si existe) sin ruido en consola. En producción las variables
// llegan por el entorno y este archivo no pisa lo ya definido.
loadDotenv({ quiet: true });

/**
 * Clave PEM obligatoria. Acepta el valor con saltos de línea escapados (`\n`)
 * en una sola línea del `.env` y los normaliza a saltos reales (NFR-005).
 */
const pem = () =>
  z
    .string()
    .min(1)
    .transform((value) => value.replace(/\\n/g, '\n'));

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  SERVICE_NAME: z.string().min(1).default('auth-service'),
  HOST: z.string().min(1).default('0.0.0.0'),
  PORT: z.coerce.number().int().positive().max(65_535).default(3001),
  // Servidor gRPC interno (007, Art. 1.2). No se publica al host ni al gateway.
  GRPC_PORT: z.coerce.number().int().positive().max(65_535).default(50_051),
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

  // argon2id (FR-006). Valores por defecto acordes a OWASP: 19 MiB, t=2, p=1.
  ARGON2_MEMORY_KIB: z.coerce.number().int().min(8).default(19_456),
  ARGON2_TIME_COST: z.coerce.number().int().min(1).default(2),
  ARGON2_PARALLELISM: z.coerce.number().int().min(1).default(1),

  // Política de autenticación (FR-010, FR-011, FR-002).
  AUTH_MAX_INTENTOS: z.coerce.number().int().min(1).default(5),
  AUTH_BLOQUEO_MINUTOS: z.coerce.number().int().min(1).default(15),
  AUTH_PASSWORD_MIN_LENGTH: z.coerce.number().int().min(8).default(8),

  // JWT de acceso (003, FR-003). Las claves llegan con los saltos de línea
  // escapados (`\n`) para caber en una sola línea del `.env`.
  JWT_ALG: z.literal('EdDSA').default('EdDSA'),
  JWT_KID: z.string().min(1).default('auth-1'),
  JWT_ISSUER: z.string().min(1).default('viceRides-auth'),
  JWT_AUDIENCE: z.string().min(1).default('viceRides'),
  JWT_PRIVATE_KEY: pem(),
  JWT_PUBLIC_KEY: pem(),
  ACCESS_TOKEN_TTL_MIN: z.coerce.number().int().min(1).default(15),

  // Refresh token y cookie (003, FR-004, FR-005).
  REFRESH_TOKEN_TTL_DIAS: z.coerce.number().int().min(1).default(7),
  REFRESH_COOKIE_NAME: z.string().min(1).default('vr_refresh'),
  REFRESH_COOKIE_PATH: z.string().min(1).default('/api/auth'),
  COOKIE_SECURE: z
    .enum(['true', 'false'])
    .default('true')
    .transform((value) => value === 'true'),

  // --- 005: cliente de cache-service (gRPC interno, Art. 3.7) ---
  CACHE_GRPC_ADDRESS: z
    .string()
    .regex(/^[^:\s]+:\d{1,5}$/, 'debe ser host:puerto')
    .default('127.0.0.1:50052'),
  // Credencial interna de las escrituras; OBLIGATORIA y nunca en el repositorio.
  CACHE_ADMIN_TOKEN: z.string().trim().min(1),
  CACHE_GRPC_TIMEOUT_MS: z.coerce.number().int().positive().default(2000),

  // --- 008: endurecimiento HTTP (FR-009, FR-010) ---
  // Límites y timeouts explícitos, configurables por entorno (Art. 3.5).
  HTTP_BODY_LIMIT_BYTES: z.coerce.number().int().positive().default(65_536),
  HTTP_REQUEST_TIMEOUT_MS: z.coerce.number().int().positive().default(30_000),
  HTTP_CONNECTION_TIMEOUT_MS: z.coerce.number().int().positive().default(60_000),
  HTTP_KEEPALIVE_TIMEOUT_MS: z.coerce.number().int().positive().default(72_000),
  HTTP_MAX_PARAM_LENGTH: z.coerce.number().int().positive().default(100),
  // El gateway va delante (Art. 1.2): por defecto se confía en X-Forwarded-For (Q5).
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

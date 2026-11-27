import { config as loadDotenv } from 'dotenv';
import { z } from 'zod';

loadDotenv({ quiet: true });

/** Direccion host:puerto de un servicio gRPC interno. */
const address = (fallback: string) =>
  z
    .string()
    .regex(/^[^:\s]+:\d{1,5}$/, 'debe ser host:puerto')
    .default(fallback);

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  SERVICE_NAME: z.string().min(1).default('gateway-translator'),
  HOST: z.string().min(1).default('127.0.0.1'),
  PORT: z.coerce.number().int().positive().max(65_535).default(3000),
  AUTH_GRPC_ADDRESS: address('127.0.0.1:50051'),
  VIAJES_GRPC_ADDRESS: address('127.0.0.1:50053'),
  DELIVERY_GRPC_ADDRESS: address('127.0.0.1:50054'),
  GRPC_TIMEOUT_MS: z.coerce.number().int().positive().default(5000),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  HTTP_BODY_LIMIT_BYTES: z.coerce.number().int().positive().default(65_536),
  HTTP_REQUEST_TIMEOUT_MS: z.coerce.number().int().positive().default(30_000),
});

/** Configuracion tipada del traductor (inmutable tras validarla). */
export type Config = Readonly<z.infer<typeof envSchema>>;

/** Error de configuracion: nombra la variable, nunca expone su valor. */
export class ConfigError extends Error {
  readonly issues: readonly string[];

  constructor(issues: readonly string[]) {
    super('Configuracion invalida → ' + issues.join('; '));
    this.name = 'ConfigError';
    this.issues = issues;
  }
}

export const loadConfig = (env: NodeJS.ProcessEnv = process.env): Config => {
  const parsed = envSchema.safeParse(env);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((issue) => {
      const variable = issue.path.join('.') || '(raiz)';
      return variable + ': ' + issue.message;
    });
    throw new ConfigError(issues);
  }
  return Object.freeze(parsed.data);
};

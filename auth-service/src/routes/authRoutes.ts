import type { FastifyInstance } from 'fastify';
import type { QueryCatalog } from '../bo/Security/loader.js';
import type { LockoutPolicy } from '../bo/Security/lockout.js';
import { Usuario } from '../bo/Security/Usuario.js';
import type { Database } from '../database/Database.js';
import { createRegisterSchema } from '../dtos/registro.dto.js';
import { ErrorNegocio } from '../errors/ErrorNegocio.js';
import type { PasswordService } from '../services/PasswordService.js';

export interface AuthRoutesOptions {
  readonly db: Database;
  readonly password: PasswordService;
  readonly lockout: LockoutPolicy;
  readonly queries: QueryCatalog;
  readonly passwordMinLength: number;
}

/**
 * Rutas explícitas de sesión de `auth-service` (Art. 4.2).
 *
 * 002 expone `POST /register`. `/login`, `/refresh`, `/logout` y
 * `/.well-known/jwks.json` (cookies `HttpOnly`, emisión de JWT) llegan en 003.
 */
export const authRoutes = async (
  app: FastifyInstance,
  options: AuthRoutesOptions,
): Promise<void> => {
  const usuario = new Usuario(options.db, {
    password: options.password,
    lockout: options.lockout,
    queries: options.queries,
  });
  const registerSchema = createRegisterSchema(options.passwordMinLength);

  app.post('/register', async (request, reply) => {
    const parsed = registerSchema.safeParse(request.body);
    if (!parsed.success) {
      const detalle = parsed.error.issues
        .map((issue) => `${issue.path.join('.') || 'cuerpo'}: ${issue.message}`)
        .join('; ');
      throw ErrorNegocio.validation(detalle);
    }
    const data = await usuario.registrar(parsed.data);
    return reply.code(201).send({ ok: true, data });
  });
};

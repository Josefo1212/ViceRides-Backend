import type { FastifyInstance } from 'fastify';

/**
 * Rutas explícitas de sesión de `auth-service`.
 *
 * `/register`, `/login`, `/refresh`, `/logout` y `/.well-known/jwks.json`
 * (cookies `HttpOnly`, emisión de JWT) se implementan en las specs 002–003.
 * En 001 el plugin se monta vacío para fijar el punto de extensión: 002–003
 * agregan rutas aquí **sin tocar `app.ts` ni `routes.ts`**.
 */
export const authRoutes = async (_app: FastifyInstance): Promise<void> => {};

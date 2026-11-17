/**
 * Contexto del usuario autenticado que recibe cada BO (Art. 4.5).
 *
 * Vive en `lib/` (transversal, importable por cualquier capa) para que los BO
 * reflejables lo usen sin importar `security/` ni `routes/` (Art. 5.2). Nunca
 * contiene el token ni el `request` de Fastify.
 */
export interface UserContext {
  readonly usuarioId: string;
  readonly email: string;
  readonly perfiles: number[];
  readonly requestId: string;
}

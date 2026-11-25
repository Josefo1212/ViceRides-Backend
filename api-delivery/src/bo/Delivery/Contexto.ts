import type { Database } from '../../database/Database.js';
import type { UserContext } from '../../lib/context.js';

/**
 * Primer BO reflejable de `api-delivery` (Art. 4.4, 4.5).
 *
 * Vive en `bo/Delivery/Contexto.ts`; el motor lo registra como
 * `Delivery_Contexto` y lo instancia con `new Contexto(db, userContext)`.
 * No ejecuta consultas MongoDB ni llama a `GetUserContext` (Q5): en `020` solo
 * expone el contexto de sesión que ya trae el JWT verificado.
 */
export class Contexto {
  // `db` llega por el contrato del motor (Art. 4.5), pero este BO no consulta
  // MongoDB; el guion bajo evita el aviso de parámetro no usado.
  constructor(
    _db: Database,
    private readonly userContext: UserContext,
  ) {}

  /** Contexto de sesión del usuario autenticado (action `GET_DELIVERY_CONTEXT`). */
  async miContexto(_params: unknown): Promise<{
    userId: string;
    perfiles: number[];
    requestId: string;
  }> {
    return {
      userId: this.userContext.usuarioId,
      perfiles: this.userContext.perfiles,
      requestId: this.userContext.requestId,
    };
  }
}

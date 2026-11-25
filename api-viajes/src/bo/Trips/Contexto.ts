import type { Database } from '../../database/Database.js';
import type { UserContext } from '../../lib/context.js';

/**
 * Primer BO reflejable de `api-viajes` (Art. 4.4, 4.5).
 *
 * Vive en `bo/Trips/Contexto.ts`; el motor lo registra como `Trips_Contexto` y
 * lo instancia con `new Contexto(db, userContext)`. En `010` no ejecuta SQL: solo
 * expone el contexto de sesión, por lo que no almacena la conexión.
 */
export class Contexto {
  // `db` llega por el contrato del motor (Art. 4.5) pero `010` no ejecuta SQL;
  // el guion bajo evita el aviso de parámetro no usado.
  constructor(
    _db: Database,
    private readonly userContext: UserContext,
  ) {}

  /** Contexto de sesión del usuario autenticado (action `GET_MY_CONTEXT`). */
  async miContexto(): Promise<{ userId: string; email: string; profiles: number[] }> {
    return {
      userId: this.userContext.usuarioId,
      email: this.userContext.email,
      profiles: this.userContext.perfiles,
    };
  }
}

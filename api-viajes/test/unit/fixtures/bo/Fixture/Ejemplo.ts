import type { Database } from '../../../../../src/database/Database.js';
import { ErrorNegocio } from '../../../../../src/errors/ErrorNegocio.js';
import type { UserContext } from '../../../../../src/lib/context.js';

/**
 * BO de prueba para el motor de reflexión (T-008). Vive fuera de `src/bo/` y se
 * registra inyectando `boRoot` en `createSecurity`. Sus métodos son de clase
 * (excepción a la flecha, Art. 4.5).
 */
export class Ejemplo {
  constructor(
    private readonly db: Database,
    private readonly userContext: UserContext,
  ) {}

  async eco(params: unknown): Promise<unknown> {
    return { params, requestId: this.userContext.requestId };
  }

  falla(): never {
    throw ErrorNegocio.badRequest('fixture');
  }
}

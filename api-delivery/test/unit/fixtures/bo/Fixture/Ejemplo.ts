import type { Database } from '../../../../../src/database/Database.js';
import type { UserContext } from '../../../../../src/lib/context.js';

/** BO de prueba para el motor de reflexión (T-010). Método de prototipo. */
export class Ejemplo {
  constructor(
    private readonly db: Database,
    private readonly userContext: UserContext,
  ) {}

  async eco(params: unknown): Promise<unknown> {
    return {
      params,
      requestId: this.userContext.requestId,
      tieneDb: this.db !== undefined,
    };
  }

  falla(): never {
    throw new Error('falla controlada del fixture');
  }
}

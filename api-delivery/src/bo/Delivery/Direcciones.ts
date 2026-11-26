import type { Database } from '../../database/Database.js';
import { DeliveryRepository } from '../../database/DeliveryRepository.js';
import { ErrorNegocio } from '../../errors/ErrorNegocio.js';
import type { DireccionEntrega } from '../../domain/documents.js';
import type { UserContext } from '../../lib/context.js';

/** Direcciones de entrega: dato propio de delivery, referenciado por email. */
export class Direcciones {
  private readonly repo: DeliveryRepository;

  constructor(
    db: Database,
    private readonly userContext: UserContext,
  ) {
    this.repo = new DeliveryRepository(db);
  }

  async listarMias(): Promise<{ email: string; direcciones: DireccionEntrega[] }> {
    const doc = await this.repo.listDireccionesByEmail(this.userContext.email);
    return { email: this.userContext.email, direcciones: doc?.direcciones ?? [] };
  }

  async agregar(params: unknown): Promise<{ email: string; total: number }> {
    const direccion = params as DireccionEntrega;
    if (direccion.etiqueta.length === 0 || direccion.direccion.length === 0) {
      throw ErrorNegocio.badRequest('etiqueta y direccion son obligatorias');
    }
    await this.repo.addDireccion(this.userContext.email, direccion);
    const doc = await this.repo.listDireccionesByEmail(this.userContext.email);
    return { email: this.userContext.email, total: doc?.direcciones.length ?? 1 };
  }
}

import type { Database } from '../../database/Database.js';
import { DeliveryRepository } from '../../database/DeliveryRepository.js';
import type { EstadoRepartidor } from '../../domain/documents.js';
import type { UserContext } from '../../lib/context.js';

interface DisponibilidadParams {
  disponible: boolean;
}

/** Solo estado operativo: identidad y vehículo siguen en auth/viajes (PostgreSQL). */
export class Repartidores {
  private readonly repo: DeliveryRepository;

  constructor(
    db: Database,
    private readonly userContext: UserContext,
  ) {
    this.repo = new DeliveryRepository(db);
  }

  async miEstado(): Promise<Record<string, unknown> | null> {
    const repartidor = await this.repo.findRepartidorByEmail(this.userContext.email);
    return repartidor === null ? null : (repartidor as unknown as Record<string, unknown>);
  }

  async actualizarDisponibilidad(
    params: unknown,
  ): Promise<{ email: string; disponible: boolean; estado_repartidor: EstadoRepartidor }> {
    const { disponible } = params as DisponibilidadParams;
    const estado: EstadoRepartidor = disponible ? 'DISPONIBLE' : 'OCUPADO';
    await this.repo.upsertRepartidor(this.userContext.email, disponible, estado);
    return { email: this.userContext.email, disponible, estado_repartidor: estado };
  }
}

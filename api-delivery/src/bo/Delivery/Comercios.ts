import type { Database } from '../../database/Database.js';
import { DeliveryRepository } from '../../database/DeliveryRepository.js';
import { ErrorNegocio } from '../../errors/ErrorNegocio.js';
import type { UserContext } from '../../lib/context.js';
import { SCHEMA_VERSION } from '../../lib/schemaVersion.js';

interface CrearComercioParams {
  nombre: string;
  categoria: string;
  entidad_federal: string;
  ciudad: string;
  zona: string;
  direccion?: string;
  menu_embebido?: unknown[];
}

interface LimiteParams {
  limite?: number;
}

/** Catálogo propio de delivery: no existe en la base relacional. */
export class Comercios {
  private readonly repo: DeliveryRepository;

  constructor(db: Database, _userContext: UserContext) {
    this.repo = new DeliveryRepository(db);
  }

  async crear(params: unknown): Promise<{ nombre: string; id: string }> {
    const p = params as CrearComercioParams;
    if ((await this.repo.findComercioByNombre(p.nombre)) !== null) {
      throw ErrorNegocio.badRequest('El nombre del comercio ya existe');
    }
    const id = await this.repo.insertComercio({
      nombre: p.nombre,
      categoria: p.categoria,
      entidad_federal: p.entidad_federal,
      ciudad: p.ciudad,
      zona: p.zona,
      ...(p.direccion === undefined ? {} : { direccion: p.direccion }),
      ...(p.menu_embebido === undefined ? {} : { menu_embebido: p.menu_embebido }),
      activo: true,
      updated_at: new Date(),
      schemaVersion: SCHEMA_VERSION,
    });
    return { nombre: p.nombre, id: id.toHexString() };
  }

  async listarActivos(params: unknown): Promise<Record<string, unknown>[]> {
    const { limite } = (params ?? {}) as LimiteParams;
    const comercios = await this.repo.listComerciosActivos(limite);
    return comercios as unknown as Record<string, unknown>[];
  }

  async buscarPorNombre(params: unknown): Promise<Record<string, unknown> | null> {
    const { nombre } = params as { nombre: string };
    const comercio = await this.repo.findComercioByNombre(nombre);
    return comercio === null ? null : (comercio as unknown as Record<string, unknown>);
  }
}

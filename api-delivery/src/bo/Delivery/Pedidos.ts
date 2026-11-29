import { ObjectId } from 'mongodb';
import type { Database } from '../../database/Database.js';
import { DeliveryRepository } from '../../database/DeliveryRepository.js';
import type { CanceladoPor, EstadoPedido } from '../../domain/documents.js';
import { ErrorNegocio } from '../../errors/ErrorNegocio.js';
import type { UserContext } from '../../lib/context.js';
import type { ItemPedidoEntrada, MontosEntrada, PagoEntrada } from '../../lib/decimal.js';
import {
  normalizarItemPedido,
  normalizarMontos,
  normalizarPago,
  serializarDecimales,
} from '../../lib/decimal.js';
import { SCHEMA_VERSION } from '../../lib/schemaVersion.js';

interface CrearPedidoParams {
  codigo_pedido: string;
  comercio_nombre: string;
  items: ItemPedidoEntrada[];
  montos: MontosEntrada;
  pago: PagoEntrada;
  entidad_federal?: string;
  ciudad?: string;
  zona_origen?: string;
  zona_destino?: string;
  distancia_km?: number;
}

interface CodigoParams {
  codigo_pedido: string;
}

interface CambiarEstadoParams extends CodigoParams {
  estado: EstadoPedido;
  cancelado_por?: CanceladoPor;
}

interface AsignarParams extends CodigoParams {
  repartidor_email?: string;
}

interface CalificarParams extends CodigoParams {
  calificacion_pedido: number;
  calificacion_repartidor?: number;
}

const calificacionValida = (valor: number): boolean =>
  Number.isInteger(valor) && valor >= 1 && valor <= 5;

/** Dueño del pedido. El cliente del pedido siempre es el `email` del JWT. */
export class Pedidos {
  private readonly repo: DeliveryRepository;

  constructor(
    db: Database,
    private readonly userContext: UserContext,
  ) {
    this.repo = new DeliveryRepository(db);
  }

  async crear(params: unknown): Promise<{ codigo_pedido: string; id: string }> {
    const p = params as CrearPedidoParams;
    if (p.items.length === 0) throw ErrorNegocio.badRequest('El pedido no tiene items');
    if ((await this.repo.findPedidoByCodigo(p.codigo_pedido)) !== null) {
      throw ErrorNegocio.badRequest('El código de pedido ya existe');
    }

    const comercio = await this.repo.findComercioByNombre(p.comercio_nombre);
    if (comercio === null || !comercio.activo) {
      throw ErrorNegocio.badRequest('Comercio no encontrado o inactivo');
    }
    const comercioId: ObjectId | undefined = comercio._id;
    if (comercioId === undefined) throw ErrorNegocio.internal('Comercio sin identificador');

    const now = new Date();
    const id = await this.repo.insertPedido({
      codigo_pedido: p.codigo_pedido,
      usuario_email: this.userContext.email,
      comercio_id: comercioId,
      nombre_comercio: comercio.nombre,
      ...(p.entidad_federal === undefined ? {} : { entidad_federal: p.entidad_federal }),
      ...(p.ciudad === undefined ? {} : { ciudad: p.ciudad }),
      ...(p.zona_origen === undefined ? {} : { zona_origen: p.zona_origen }),
      ...(p.zona_destino === undefined ? {} : { zona_destino: p.zona_destino }),
      ...(p.distancia_km === undefined ? {} : { distancia_km: p.distancia_km }),
      estado_pedido: 'SOLICITADO',
      items_embebidos: p.items.map(normalizarItemPedido),
      montos_embebidos: normalizarMontos(p.montos),
      pago_embebido: normalizarPago(p.pago),
      fechas_embebidas: { fecha_solicitud: now },
      created_at: now,
      updated_at: now,
      schemaVersion: SCHEMA_VERSION,
    });
    return { codigo_pedido: p.codigo_pedido, id: id.toHexString() };
  }

  async obtener(params: unknown): Promise<Record<string, unknown>> {
    const { codigo_pedido } = params as CodigoParams;
    const pedido = await this.repo.findPedidoByCodigo(codigo_pedido);
    if (pedido === null) throw ErrorNegocio.badRequest('Pedido no encontrado');
    if (pedido.usuario_email !== this.userContext.email) {
      throw ErrorNegocio.forbidden('El pedido pertenece a otro usuario');
    }
    return serializarDecimales(pedido) as unknown as Record<string, unknown>;
  }

  async listarMios(params: unknown): Promise<Record<string, unknown>[]> {
    const { limite } = (params ?? {}) as { limite?: number };
    const pedidos = await this.repo.listPedidosByUsuario(this.userContext.email, limite);
    return pedidos.map((pedido) => serializarDecimales(pedido) as unknown) as Record<
      string,
      unknown
    >[];
  }

  async listarPorComercio(params: unknown): Promise<Record<string, unknown>[]> {
    const { comercio_id, limite } = params as { comercio_id: string; limite?: number };
    if (!/^[0-9a-fA-F]{24}$/.test(comercio_id)) {
      throw ErrorNegocio.badRequest('comercio_id debe ser un ObjectId de 24 hex');
    }
    const pedidos = await this.repo.listPedidosByComercio(new ObjectId(comercio_id), limite);
    return pedidos.map((pedido) => serializarDecimales(pedido) as unknown) as Record<
      string,
      unknown
    >[];
  }

  async listarPorEstado(params: unknown): Promise<Record<string, unknown>[]> {
    const { estado, limite } = params as { estado: EstadoPedido; limite?: number };
    const pedidos = await this.repo.listPedidosByEstado(estado, limite);
    return pedidos.map((pedido) => serializarDecimales(pedido) as unknown) as Record<
      string,
      unknown
    >[];
  }

  async cambiarEstado(params: unknown): Promise<{ codigo_pedido: string; modificado: boolean }> {
    const p = params as CambiarEstadoParams;
    if (p.estado === 'CANCELADO' && p.cancelado_por === undefined) {
      throw ErrorNegocio.badRequest('cancelado_por es obligatorio al cancelar');
    }
    if (p.cancelado_por !== undefined && p.estado !== 'CANCELADO') {
      throw ErrorNegocio.badRequest('cancelado_por solo aplica al cancelar');
    }
    const modificados = await this.repo.cambiarEstado(p.codigo_pedido, p.estado, p.cancelado_por);
    if (modificados === 0) {
      throw ErrorNegocio.badRequest('Pedido no encontrado o transición inválida');
    }
    return { codigo_pedido: p.codigo_pedido, modificado: true };
  }

  async asignarRepartidor(
    params: unknown,
  ): Promise<{ codigo_pedido: string; modificado: boolean }> {
    const p = params as AsignarParams;
    const email = p.repartidor_email ?? this.userContext.email;
    const modificados = await this.repo.asignarRepartidor(p.codigo_pedido, email);
    if (modificados === 0) {
      throw ErrorNegocio.badRequest('Pedido no encontrado o ya asignado');
    }
    return { codigo_pedido: p.codigo_pedido, modificado: true };
  }

  async calificar(params: unknown): Promise<{ codigo_pedido: string; modificado: boolean }> {
    const p = params as CalificarParams;
    if (!calificacionValida(p.calificacion_pedido)) {
      throw ErrorNegocio.badRequest('calificacion_pedido debe estar entre 1 y 5');
    }
    if (p.calificacion_repartidor !== undefined && !calificacionValida(p.calificacion_repartidor)) {
      throw ErrorNegocio.badRequest('calificacion_repartidor debe estar entre 1 y 5');
    }
    const pedido = await this.repo.findPedidoByCodigo(p.codigo_pedido);
    if (pedido === null) throw ErrorNegocio.badRequest('Pedido no encontrado');
    if (pedido.usuario_email !== this.userContext.email) {
      throw ErrorNegocio.forbidden('El pedido pertenece a otro usuario');
    }
    const modificados = await this.repo.calificarPedido(
      p.codigo_pedido,
      p.calificacion_pedido,
      p.calificacion_repartidor,
    );
    if (modificados === 0) {
      throw ErrorNegocio.badRequest('Solo se puede calificar un pedido completado y una vez');
    }
    return { codigo_pedido: p.codigo_pedido, modificado: true };
  }
}

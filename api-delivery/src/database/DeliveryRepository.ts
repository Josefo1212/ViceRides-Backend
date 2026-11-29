import type { ObjectId } from 'mongodb';
import type { Database } from './Database.js';
import { SCHEMA_VERSION } from '../lib/schemaVersion.js';
import type {
  CanceladoPor,
  ComercioDoc,
  DireccionEntrega,
  DireccionesDoc,
  EstadoPedido,
  EstadoRepartidor,
  PedidoDoc,
  RepartidorDoc,
} from '../domain/documents.js';

const MAX_LISTA = 50;

/** Estado de destino → estados origen permitidos; null = solo creación. */
const ORIGENES_POR_ESTADO: Record<EstadoPedido, EstadoPedido[] | null> = {
  SOLICITADO: null,
  EN_CURSO: ['SOLICITADO'],
  COMPLETADO: ['EN_CURSO'],
  CANCELADO: ['SOLICITADO', 'EN_CURSO'],
};

/** Estado operativo → fecha que debe congelar el cambio (origen del DW). */
const FECHA_POR_ESTADO: Partial<Record<EstadoPedido, string>> = {
  EN_CURSO: 'fechas_embebidas.fecha_recogida',
  COMPLETADO: 'fechas_embebidas.fecha_entrega',
  CANCELADO: 'fechas_embebidas.fecha_cancelacion',
};

/**
 * Acceso a las cinco colecciones de delivery. Todo documento escrito lleva
 * `schemaVersion` y `updated_at`; la identidad se referencia por `email`
 * (clave natural del JWT de auth-service), nunca como copia maestra.
 */
export class DeliveryRepository {
  constructor(private readonly db: Database) {}

  private pedidos() {
    return this.db.collection<PedidoDoc>('pedidos');
  }

  private comercios() {
    return this.db.collection<ComercioDoc>('comercios');
  }

  private repartidores() {
    return this.db.collection<RepartidorDoc>('repartidores');
  }

  private direcciones() {
    return this.db.collection<DireccionesDoc>('direcciones_entrega');
  }

  async insertPedido(doc: PedidoDoc): Promise<ObjectId> {
    const result = await this.pedidos().insertOne(doc);
    return result.insertedId;
  }

  findPedidoByCodigo(codigo: string): Promise<PedidoDoc | null> {
    return this.pedidos().findOne({ codigo_pedido: codigo });
  }

  listPedidosByUsuario(email: string, limite = MAX_LISTA): Promise<PedidoDoc[]> {
    return this.pedidos()
      .find({ usuario_email: email })
      .sort({ created_at: -1 })
      .limit(limite)
      .toArray();
  }

  listPedidosByComercio(comercioId: ObjectId, limite = MAX_LISTA): Promise<PedidoDoc[]> {
    return this.pedidos()
      .find({ comercio_id: comercioId })
      .sort({ created_at: -1 })
      .limit(limite)
      .toArray();
  }

  listPedidosByEstado(estado: EstadoPedido, limite = MAX_LISTA): Promise<PedidoDoc[]> {
    return this.pedidos()
      .find({ estado_pedido: estado })
      .sort({ updated_at: -1 })
      .limit(limite)
      .toArray();
  }

  /** Único punto de escritura de `updated_at`; devuelve documentos encontrados. */
  private async actualizarPedido(
    filtro: Record<string, unknown>,
    campos: Record<string, unknown>,
  ): Promise<number> {
    const result = await this.pedidos().updateOne(
      filtro as never,
      { $set: { ...campos, updated_at: new Date() } } as never,
    );
    return result.matchedCount;
  }

  async cambiarEstado(
    codigo: string,
    estado: EstadoPedido,
    canceladoPor?: CanceladoPor,
  ): Promise<number> {
    const campoFecha = FECHA_POR_ESTADO[estado];
    const origenes = ORIGENES_POR_ESTADO[estado];
    if (origenes === null) return 0;
    return this.actualizarPedido(
      {
        codigo_pedido: codigo,
        estado_pedido: { $in: origenes },
      },
      {
        estado_pedido: estado,
        ...(canceladoPor === undefined ? {} : { cancelado_por: canceladoPor }),
        ...(campoFecha === undefined ? {} : { [campoFecha]: new Date() }),
      },
    );
  }

  async asignarRepartidor(codigo: string, repartidorEmail: string): Promise<number> {
    return this.actualizarPedido(
      {
        codigo_pedido: codigo,
        estado_pedido: 'SOLICITADO',
        $or: [{ repartidor_email: { $exists: false } }, { repartidor_email: null }],
        'fechas_embebidas.fecha_asignacion': { $exists: false },
      },
      {
        repartidor_email: repartidorEmail,
        'fechas_embebidas.fecha_asignacion': new Date(),
      },
    );
  }

  async calificarPedido(
    codigo: string,
    calificacionPedido: number,
    calificacionRepartidor?: number,
  ): Promise<number> {
    return this.actualizarPedido(
      {
        codigo_pedido: codigo,
        estado_pedido: 'COMPLETADO',
        'calificaciones_embebidas.calificacion_pedido': { $exists: false },
      },
      {
        'calificaciones_embebidas.calificacion_pedido': calificacionPedido,
        ...(calificacionRepartidor === undefined
          ? {}
          : { 'calificaciones_embebidas.calificacion_repartidor': calificacionRepartidor }),
      },
    );
  }

  async insertComercio(doc: ComercioDoc): Promise<ObjectId> {
    const result = await this.comercios().insertOne(doc);
    return result.insertedId;
  }

  findComercioByNombre(nombre: string): Promise<ComercioDoc | null> {
    return this.comercios().findOne({ nombre });
  }

  listComerciosActivos(limite = MAX_LISTA): Promise<ComercioDoc[]> {
    return this.comercios().find({ activo: true }).sort({ nombre: 1 }).limit(limite).toArray();
  }

  findRepartidorByEmail(email: string): Promise<RepartidorDoc | null> {
    return this.repartidores().findOne({ email });
  }

  async upsertRepartidor(
    email: string,
    disponible: boolean,
    estado: EstadoRepartidor,
  ): Promise<void> {
    const now = new Date();
    await this.repartidores().updateOne(
      { email },
      {
        $setOnInsert: { email, created_at: now, schemaVersion: SCHEMA_VERSION },
        $set: { disponible, estado_repartidor: estado, updated_at: now },
      },
      { upsert: true },
    );
  }

  listDireccionesByEmail(email: string): Promise<DireccionesDoc | null> {
    return this.direcciones().findOne({ email });
  }

  async addDireccion(email: string, direccion: DireccionEntrega): Promise<void> {
    const now = new Date();
    await this.direcciones().updateOne(
      { email },
      {
        $setOnInsert: { email, created_at: now, schemaVersion: SCHEMA_VERSION },
        $set: { updated_at: now },
        $push: { direcciones: direccion },
      },
      { upsert: true },
    );
  }
}

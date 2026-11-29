import type { Decimal128, ObjectId } from 'mongodb';

/** Contrato v2: nombres snake_case igual que en la BD real y en db/schema.mongodb.dbml. */

export type EstadoPedido = 'SOLICITADO' | 'EN_CURSO' | 'COMPLETADO' | 'CANCELADO';
export type CanceladoPor = 'PASAJERO' | 'CONDUCTOR' | 'COMERCIO' | 'SISTEMA';
export type MetodoPago = 'PAGO_MOVIL' | 'ZELLE' | 'EFECTIVO' | 'TARJETA' | 'BINANCE_PAY';
export type Moneda = 'USD' | 'VES' | 'USDT';
export type EstadoPago = 'PENDIENTE' | 'APROBADO' | 'RECHAZADO';
export type EstadoRepartidor = 'DISPONIBLE' | 'OCUPADO' | 'INACTIVO';

export interface ItemPedido {
  sku: string;
  nombre: string;
  categoria: string;
  cantidad: number;
  precio_unitario_usd: Decimal128;
  subtotal_usd: Decimal128;
}

export interface MontosPedido {
  subtotal_items_usd: Decimal128;
  tarifa_envio_usd: Decimal128;
  descuento_usd: Decimal128;
  monto_total_usd: Decimal128;
}

export interface PagoPedido {
  metodo_pago: MetodoPago;
  moneda: Moneda;
  monto_pagado: Decimal128;
  estado_pago: EstadoPago;
  tasa_cambio?: Decimal128;
  referencia?: string;
}

/** Trazabilidad temporal del pedido; la escribe el BO, nunca el cliente. */
export interface FechasEmbebidas {
  fecha_solicitud?: Date;
  fecha_asignacion?: Date;
  fecha_recogida?: Date;
  fecha_entrega?: Date;
  fecha_cancelacion?: Date;
}

/** Calificaciones del pedido y del repartidor (1..5). */
export interface CalificacionesEmbebidas {
  calificacion_pedido?: number;
  calificacion_repartidor?: number;
}

export interface DireccionEntrega {
  etiqueta: string;
  zona: string;
  direccion: string;
}

export interface PedidoDoc {
  _id?: ObjectId;
  codigo_pedido: string;
  usuario_email: string;
  auth_usuario_id?: string | null;
  comercio_id: ObjectId;
  nombre_comercio?: string;
  repartidor_email?: string | null;
  conductor_id?: string | null;
  entidad_federal?: string;
  ciudad?: string;
  zona_origen?: string;
  zona_destino?: string;
  distancia_km?: number;
  estado_pedido: EstadoPedido;
  cancelado_por?: CanceladoPor | null;
  items_embebidos: ItemPedido[];
  montos_embebidos: MontosPedido;
  pago_embebido: PagoPedido;
  fechas_embebidas?: FechasEmbebidas;
  calificaciones_embebidas?: CalificacionesEmbebidas;
  created_at: Date;
  updated_at: Date;
  schemaVersion: number;
}

export interface ItemMenu {
  sku: string;
  nombre: string;
  categoria: string;
  precio_usd: Decimal128;
  disponible?: boolean;
}

export interface ComercioDoc {
  _id?: ObjectId;
  nombre: string;
  categoria: string;
  entidad_federal: string;
  ciudad: string;
  zona: string;
  direccion?: string | null;
  activo: boolean;
  menu_embebido?: ItemMenu[];
  created_at?: Date;
  updated_at: Date;
  schemaVersion: number;
}

export interface RepartidorDoc {
  _id?: ObjectId;
  email: string;
  conductor_id?: string | null;
  disponible: boolean;
  estado_repartidor: EstadoRepartidor;
  pedido_actual_id?: ObjectId | null;
  ultima_ubicacion?: unknown | null;
  created_at?: Date;
  updated_at: Date;
  schemaVersion: number;
}

export interface DireccionesDoc {
  _id?: ObjectId;
  email: string;
  direcciones: DireccionEntrega[];
  created_at?: Date;
  updated_at: Date;
  schemaVersion: number;
}

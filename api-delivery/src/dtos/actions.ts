import { z } from 'zod';
import { decimalString } from '../lib/decimal.js';

/**
 * Registro de esquemas Zod por `action` (Art. 3.6).
 *
 * Cada `action` pública DEBE tener aquí su esquema; una `action` sin esquema NO
 * se ejecuta (`validate` responde `500 INTERNAL_ERROR`). Identidad y permisos
 * vienen del JWT y del descriptor resuelto por `cache-service`, nunca del
 * cliente (AC-009). Los parámetros de dominio usan los nombres snake_case del
 * contrato v2 de MongoDB.
 */

const codigo = z.string().min(1).max(40);
const email = z.string().regex(/^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/i);
const limite = z.number().int().positive().max(100).optional();
const estadoPedido = z.enum(['SOLICITADO', 'EN_CURSO', 'COMPLETADO', 'CANCELADO']);
const itemPedido = z.strictObject({
  sku: z.string().min(1),
  nombre: z.string().min(1),
  categoria: z.string().min(1),
  cantidad: z.number().int().positive(),
  precio_unitario_usd: decimalString,
  subtotal_usd: decimalString,
});
const montos = z.strictObject({
  subtotal_items_usd: decimalString,
  tarifa_envio_usd: decimalString,
  descuento_usd: decimalString,
  monto_total_usd: decimalString,
});
const pago = z.strictObject({
  metodo_pago: z.enum(['PAGO_MOVIL', 'ZELLE', 'EFECTIVO', 'TARJETA', 'BINANCE_PAY']),
  moneda: z.enum(['USD', 'VES', 'USDT']),
  monto_pagado: decimalString,
  estado_pago: z.enum(['PENDIENTE', 'APROBADO', 'RECHAZADO']),
  tasa_cambio: decimalString.optional(),
  referencia: z.string().optional(),
});

const itemMenu = z.strictObject({
  sku: z.string().min(1),
  nombre: z.string().min(1),
  categoria: z.string().min(1),
  precio_usd: decimalString,
  disponible: z.boolean().optional(),
});

export const actionSchemas = {
  /** Contexto de sesión (BO `Delivery.Contexto.miContexto`). */
  GET_DELIVERY_CONTEXT: z.strictObject({}),

  /** Pedidos */
  CREAR_PEDIDO: z.strictObject({
    codigo_pedido: codigo,
    comercio_nombre: z.string().min(1).max(120),
    items: z.array(itemPedido).min(1),
    montos,
    pago,
    entidad_federal: z.string().optional(),
    ciudad: z.string().optional(),
    zona_origen: z.string().optional(),
    zona_destino: z.string().optional(),
    distancia_km: z.number().nonnegative().optional(),
  }),
  OBTENER_PEDIDO: z.strictObject({ codigo_pedido: codigo }),
  LISTAR_MIS_PEDIDOS: z.strictObject({ limite }),
  LISTAR_PEDIDOS_POR_COMERCIO: z.strictObject({
    comercio_id: z.string().regex(/^[0-9a-fA-F]{24}$/),
    limite,
  }),
  LISTAR_PEDIDOS_POR_ESTADO: z.strictObject({ estado: estadoPedido, limite }),
  CAMBIAR_ESTADO_PEDIDO: z.strictObject({
    codigo_pedido: codigo,
    estado: estadoPedido,
    cancelado_por: z.enum(['PASAJERO', 'CONDUCTOR', 'COMERCIO', 'SISTEMA']).optional(),
  }),
  ASIGNAR_REPARTIDOR: z.strictObject({
    codigo_pedido: codigo,
    repartidor_email: email.optional(),
  }),
  CALIFICAR_PEDIDO: z.strictObject({
    codigo_pedido: codigo,
    calificacion_pedido: z.number().int().min(1).max(5),
    calificacion_repartidor: z.number().int().min(1).max(5).optional(),
  }),

  /** Comercios */
  CREAR_COMERCIO: z.strictObject({
    nombre: z.string().min(1).max(120),
    categoria: z.string().min(1),
    entidad_federal: z.string().min(1),
    ciudad: z.string().min(1),
    zona: z.string().min(1),
    direccion: z.string().optional(),
    menu_embebido: z.array(itemMenu).optional(),
  }),
  LISTAR_COMERCIOS_ACTIVOS: z.strictObject({ limite }),
  BUSCAR_COMERCIO: z.strictObject({ nombre: z.string().min(1) }),

  /** Repartidores */
  MI_ESTADO_REPARTIDOR: z.strictObject({}),
  ACTUALIZAR_DISPONIBILIDAD_REPARTIDOR: z.strictObject({ disponible: z.boolean() }),

  /** Direcciones de entrega */
  LISTAR_MIS_DIRECCIONES: z.strictObject({}),
  AGREGAR_DIRECCION: z.strictObject({
    etiqueta: z.string().min(1),
    zona: z.string().min(1),
    direccion: z.string().min(1),
  }),
} as const;

export type ActionName = keyof typeof actionSchemas;

const REGISTRY: Record<string, z.ZodType> = actionSchemas;

/** Esquema de una `action`, o `undefined` si no está registrada. */
export const schemaFor = (action: string): z.ZodType | undefined => REGISTRY[action];

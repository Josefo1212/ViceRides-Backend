import { Decimal128 } from 'mongodb';
import { z } from 'zod';
import type { ItemMenu, ItemPedido, MontosPedido, PagoPedido } from '../domain/documents.js';
import { ErrorNegocio } from '../errors/ErrorNegocio.js';

/**
 * Dinero exacto para MongoDB (BSON decimal / Decimal128).
 *
 * La API acepta cadenas como "12.30", nunca JSON number, para que la
 * precision no se pierda antes de llegar al servidor. Las guardamos como
 * Decimal128 y las devolvemos como cadena con dos decimales.
 */
export const DINERO_REGEX = /^[0-9]+([.][0-9]{1,2})?$/;

const conDosDecimales = (valor: string): string => {
  const [enteros, decimales = ''] = valor.split('.');
  return enteros + '.' + (decimales + '00').slice(0, 2);
};

export const decimalString = z
  .string()
  .regex(DINERO_REGEX, 'debe ser un importe con hasta 2 decimales')
  .transform((valor) => new Decimal128(conDosDecimales(valor)));

export type EntradaDecimal = string | Decimal128;

export const aDecimal128 = (valor: EntradaDecimal, campo: string): Decimal128 => {
  if (valor instanceof Decimal128) return valor;
  if (typeof valor === 'string' && DINERO_REGEX.test(valor)) {
    return new Decimal128(conDosDecimales(valor));
  }
  throw ErrorNegocio.validation(campo + ' debe ser un importe con hasta 2 decimales');
};

export interface ItemPedidoEntrada extends Omit<
  ItemPedido,
  'precio_unitario_usd' | 'subtotal_usd'
> {
  precio_unitario_usd: EntradaDecimal;
  subtotal_usd: EntradaDecimal;
}

export interface MontosEntrada {
  subtotal_items_usd: EntradaDecimal;
  tarifa_envio_usd: EntradaDecimal;
  descuento_usd: EntradaDecimal;
  monto_total_usd: EntradaDecimal;
}

export interface PagoEntrada extends Omit<PagoPedido, 'monto_pagado' | 'tasa_cambio'> {
  monto_pagado: EntradaDecimal;
  tasa_cambio?: EntradaDecimal;
}

export interface ItemMenuEntrada extends Omit<ItemMenu, 'precio_usd'> {
  precio_usd: EntradaDecimal;
}

export const normalizarItemPedido = (item: ItemPedidoEntrada): ItemPedido => ({
  ...item,
  precio_unitario_usd: aDecimal128(item.precio_unitario_usd, 'precio_unitario_usd'),
  subtotal_usd: aDecimal128(item.subtotal_usd, 'subtotal_usd'),
});

export const normalizarMontos = (montos: MontosEntrada): MontosPedido => ({
  subtotal_items_usd: aDecimal128(montos.subtotal_items_usd, 'subtotal_items_usd'),
  tarifa_envio_usd: aDecimal128(montos.tarifa_envio_usd, 'tarifa_envio_usd'),
  descuento_usd: aDecimal128(montos.descuento_usd, 'descuento_usd'),
  monto_total_usd: aDecimal128(montos.monto_total_usd, 'monto_total_usd'),
});

export const normalizarPago = (pago: PagoEntrada): PagoPedido => {
  const { tasa_cambio, ...resto } = pago;
  return {
    ...resto,
    monto_pagado: aDecimal128(pago.monto_pagado, 'monto_pagado'),
    ...(tasa_cambio === undefined ? {} : { tasa_cambio: aDecimal128(tasa_cambio, 'tasa_cambio') }),
  };
};

export const normalizarItemMenu = (item: ItemMenuEntrada): ItemMenu => ({
  ...item,
  precio_usd: aDecimal128(item.precio_usd, 'precio_usd'),
});

export const serializarDecimales = <T>(valor: T): T => {
  if (valor instanceof Decimal128) return valor.toString() as T;
  if (Array.isArray(valor)) return valor.map((entry) => serializarDecimales(entry)) as T;
  if (valor !== null && typeof valor === 'object' && valor.constructor === Object) {
    const entradas = Object.entries(valor as Record<string, unknown>).map(([clave, entry]) => [
      clave,
      serializarDecimales(entry),
    ]);
    return Object.fromEntries(entradas) as T;
  }
  return valor;
};

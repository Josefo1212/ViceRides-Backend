import { Decimal128 } from 'mongodb';
import { describe, expect, it } from 'vitest';
import { actionSchemas, schemaFor, type ActionName } from '../../src/dtos/actions.js';

describe('registro de actions (T-011 / FR-010 / AC-009)', () => {
  it('contiene GET_DELIVERY_CONTEXT y las actions de dominio con esquema estricto', () => {
    const esperadas = [
      'GET_DELIVERY_CONTEXT',
      'CREAR_PEDIDO',
      'OBTENER_PEDIDO',
      'LISTAR_MIS_PEDIDOS',
      'LISTAR_PEDIDOS_POR_COMERCIO',
      'LISTAR_PEDIDOS_POR_ESTADO',
      'CAMBIAR_ESTADO_PEDIDO',
      'ASIGNAR_REPARTIDOR',
      'CALIFICAR_PEDIDO',
      'CREAR_COMERCIO',
      'LISTAR_COMERCIOS_ACTIVOS',
      'BUSCAR_COMERCIO',
      'MI_ESTADO_REPARTIDOR',
      'ACTUALIZAR_DISPONIBILIDAD_REPARTIDOR',
      'LISTAR_MIS_DIRECCIONES',
      'AGREGAR_DIRECCION',
    ];
    expect(Object.keys(actionSchemas)).toEqual(esperadas);
    for (const nombre of esperadas) expect(schemaFor(nombre)).toBeDefined();
  });

  it('una action sin esquema devuelve undefined (no se ejecuta)', () => {
    expect(schemaFor('NO_EXISTE')).toBeUndefined();
    expect(schemaFor('GET_MY_CONTEXT')).toBeUndefined();
  });

  it('acepta params vacíos y rechaza cualquier campo extra', () => {
    const schema = schemaFor('GET_DELIVERY_CONTEXT');
    expect(schema?.safeParse({}).success).toBe(true);
    for (const params of [
      { extra: 1 },
      { userId: 'inyectado' },
      { perfiles: [1] },
      { requestId: 'inyectado' },
      { email: 'user@example.com' },
    ]) {
      expect(schema?.safeParse(params).success, JSON.stringify(params)).toBe(false);
    }
  });

  it('rechaza parámetros incompletos o con campos extra en las actions de dominio', () => {
    expect(schemaFor('CREAR_PEDIDO')?.safeParse({}).success).toBe(false);
    expect(
      schemaFor('AGREGAR_DIRECCION')?.safeParse({
        etiqueta: 'Casa',
        zona: 'Centro',
        direccion: 'Av. Principal 1',
        usuario_email: 'inyectado@example.com',
      }).success,
    ).toBe(false);
    expect(
      schemaFor('ACTUALIZAR_DISPONIBILIDAD_REPARTIDOR')?.safeParse({ disponible: true }).success,
    ).toBe(true);
  });

  it('CREAR_PEDIDO exige importes como cadena y los convierte a Decimal128', () => {
    const schema = schemaFor('CREAR_PEDIDO');
    const params = {
      codigo_pedido: 'PED-D',
      comercio_nombre: 'Farmacia Central',
      items: [
        {
          sku: 'FC-1',
          nombre: 'Vitamina C',
          categoria: 'Suplementos',
          cantidad: 1,
          precio_unitario_usd: '6.5',
          subtotal_usd: '6.50',
        },
      ],
      montos: {
        subtotal_items_usd: '6.50',
        tarifa_envio_usd: '1.25',
        descuento_usd: '0',
        monto_total_usd: '7.75',
      },
      pago: {
        metodo_pago: 'ZELLE',
        moneda: 'USD',
        monto_pagado: '7.75',
        estado_pago: 'APROBADO',
      },
    };
    const valido = schema?.safeParse(params);
    expect(valido?.success).toBe(true);
    if (valido?.success) {
      expect(valido.data.items[0]?.precio_unitario_usd).toBeInstanceOf(Decimal128);
      expect(valido.data.items[0]?.precio_unitario_usd.toString()).toBe('6.50');
      expect(valido.data.montos.monto_total_usd.toString()).toBe('7.75');
      expect(valido.data.pago.monto_pagado.toString()).toBe('7.75');
    }

    expect(
      schema?.safeParse({ ...params, pago: { ...params.pago, monto_pagado: 7.75 } }).success,
    ).toBe(false);
    expect(
      schema?.safeParse({
        ...params,
        montos: { ...params.montos, monto_total_usd: '7.755' },
      }).success,
    ).toBe(false);
  });

  it('CREAR_COMERCIO valida el precio del menú como cadena decimal', () => {
    const schema = schemaFor('CREAR_COMERCIO');
    const base = {
      nombre: 'Farmacia Central',
      categoria: 'Farmacia',
      entidad_federal: 'Caracas',
      ciudad: 'Caracas',
      zona: 'Centro',
    };
    expect(
      schema?.safeParse({
        ...base,
        menu_embebido: [
          { sku: 'FC-1', nombre: 'Vitamina C', categoria: 'Suplementos', precio_usd: '6.5' },
        ],
      }).success,
    ).toBe(true);
    expect(
      schema?.safeParse({
        ...base,
        menu_embebido: [
          { sku: 'FC-1', nombre: 'Vitamina C', categoria: 'Suplementos', precio_usd: 6.5 },
        ],
      }).success,
    ).toBe(false);
  });

  it('ActionName deriva de las claves del registro', () => {
    const nombre: ActionName = 'GET_DELIVERY_CONTEXT';
    expect(actionSchemas[nombre]).toBeDefined();
    const otro: ActionName = 'CREAR_PEDIDO';
    expect(actionSchemas[otro]).toBeDefined();
  });
});

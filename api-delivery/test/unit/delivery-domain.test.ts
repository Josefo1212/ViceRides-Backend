import { Decimal128, ObjectId } from 'mongodb';
import { describe, expect, it, vi } from 'vitest';
import { Comercios } from '../../src/bo/Delivery/Comercios.js';
import { Direcciones } from '../../src/bo/Delivery/Direcciones.js';
import { Pedidos } from '../../src/bo/Delivery/Pedidos.js';
import { Repartidores } from '../../src/bo/Delivery/Repartidores.js';
import type { Database } from '../../src/database/Database.js';
import type { UserContext } from '../../src/lib/context.js';
import { createSecurity } from '../../src/security/Security.js';

const userContext: UserContext = {
  usuarioId: 'u-1',
  email: 'ana@example.com',
  perfiles: [2, 3],
  requestId: 'req-1',
};

const coleccionFalsa = () => ({
  findOne: vi.fn(async () => null),
  insertOne: vi.fn(async () => ({ insertedId: new ObjectId() })),
  updateOne: vi.fn(async () => ({ matchedCount: 1, upsertedCount: 0 })),
  find: vi.fn(() => ({
    sort: vi.fn(() => ({
      limit: vi.fn(() => ({ toArray: vi.fn(async () => []) })),
    })),
  })),
});

const crearDb = (colecciones: Record<string, ReturnType<typeof coleccionFalsa>>) =>
  ({
    collection: (name: string) => colecciones[name] ?? coleccionFalsa(),
  }) as unknown as Database;

const item = {
  sku: 'PZA-1',
  nombre: 'Pizza',
  categoria: 'Comida Rápida',
  cantidad: 2,
  precio_unitario_usd: '5.00',
  subtotal_usd: '10.00',
};
const montos = {
  subtotal_items_usd: '10.00',
  tarifa_envio_usd: '2.00',
  descuento_usd: '0.00',
  monto_total_usd: '12.00',
};
const pago = {
  metodo_pago: 'PAGO_MOVIL' as const,
  moneda: 'USD' as const,
  monto_pagado: '12.00',
  estado_pago: 'APROBADO' as const,
};

describe('dominio de delivery sobre MongoDB (contrato v2)', () => {
  it('crea un pedido con el email del JWT, snapshot del comercio y schemaVersion', async () => {
    const pedidos = coleccionFalsa();
    const comercios = coleccionFalsa();
    const comercioId = new ObjectId();
    comercios.findOne.mockResolvedValue({
      _id: comercioId,
      nombre: 'Pizzería Central',
      activo: true,
    });
    const db = crearDb({ pedidos, comercios });

    const resultado = await new Pedidos(db, userContext).crear({
      codigo_pedido: 'PED-1',
      comercio_nombre: 'Pizzería Central',
      items: [item],
      montos,
      pago,
    });

    expect(resultado.codigo_pedido).toBe('PED-1');
    expect(pedidos.insertOne).toHaveBeenCalledTimes(1);
    const doc = pedidos.insertOne.mock.calls[0]?.[0];
    expect(doc).toMatchObject({
      usuario_email: 'ana@example.com',
      comercio_id: comercioId,
      nombre_comercio: 'Pizzería Central',
      estado_pedido: 'SOLICITADO',
      schemaVersion: 2,
    });
    const guardado = doc as {
      items_embebidos: { precio_unitario_usd: Decimal128; subtotal_usd: Decimal128 }[];
      montos_embebidos: Record<string, Decimal128>;
      pago_embebido: { monto_pagado: Decimal128 };
    };
    expect(guardado.items_embebidos[0]?.precio_unitario_usd).toBeInstanceOf(Decimal128);
    expect(guardado.items_embebidos[0]?.precio_unitario_usd.toString()).toBe('5.00');
    expect(guardado.items_embebidos[0]?.subtotal_usd.toString()).toBe('10.00');
    expect(Object.values(guardado.montos_embebidos).map((valor) => valor.toString())).toEqual([
      '10.00',
      '2.00',
      '0.00',
      '12.00',
    ]);
    expect(guardado.pago_embebido.monto_pagado).toBeInstanceOf(Decimal128);
    expect(guardado.pago_embebido.monto_pagado.toString()).toBe('12.00');
    expect(doc?.created_at).toBeInstanceOf(Date);
    expect(doc?.updated_at).toBeInstanceOf(Date);
  });

  it('devuelve los importes como cadena en las lecturas del BO', async () => {
    const pedidos = coleccionFalsa();
    pedidos.findOne.mockResolvedValue({
      codigo_pedido: 'PED-1',
      usuario_email: userContext.email,
      items_embebidos: [{ sku: 'PZA-1', precio_unitario_usd: new Decimal128('5.00') }],
      montos_embebidos: { monto_total_usd: new Decimal128('12.00') },
      pago_embebido: { monto_pagado: new Decimal128('12.00') },
    });
    const detalle = await new Pedidos(crearDb({ pedidos }), userContext).obtener({
      codigo_pedido: 'PED-1',
    });
    expect(detalle).toMatchObject({
      items_embebidos: [{ precio_unitario_usd: '5.00' }],
      montos_embebidos: { monto_total_usd: '12.00' },
      pago_embebido: { monto_pagado: '12.00' },
    });
    expect(JSON.stringify(detalle)).not.toContain('$numberDecimal');
  });

  it('rechaza un pedido duplicado y un comercio inactivo', async () => {
    const pedidos = coleccionFalsa();
    const comercios = coleccionFalsa();
    pedidos.findOne.mockResolvedValue({ codigo_pedido: 'PED-1' });
    const bo = new Pedidos(crearDb({ pedidos, comercios }), userContext);
    await expect(
      bo.crear({ codigo_pedido: 'PED-1', comercio_nombre: 'X', items: [item], montos, pago }),
    ).rejects.toThrow('código de pedido ya existe');

    pedidos.findOne.mockResolvedValue(null);
    comercios.findOne.mockResolvedValue({ _id: new ObjectId(), nombre: 'X', activo: false });
    await expect(
      bo.crear({ codigo_pedido: 'PED-2', comercio_nombre: 'X', items: [item], montos, pago }),
    ).rejects.toThrow('Comercio no encontrado o inactivo');
  });

  it('impide leer el pedido de otro usuario', async () => {
    const pedidos = coleccionFalsa();
    pedidos.findOne.mockResolvedValue({
      codigo_pedido: 'PED-1',
      usuario_email: 'otro@example.com',
    });
    const bo = new Pedidos(crearDb({ pedidos }), userContext);
    await expect(bo.obtener({ codigo_pedido: 'PED-1' })).rejects.toThrow('otro usuario');
  });

  it('exige cancelado_por al cancelar y escribe updated_at', async () => {
    const pedidos = coleccionFalsa();
    const bo = new Pedidos(crearDb({ pedidos }), userContext);
    await expect(bo.cambiarEstado({ codigo_pedido: 'PED-1', estado: 'CANCELADO' })).rejects.toThrow(
      'cancelado_por es obligatorio',
    );

    await bo.cambiarEstado({
      codigo_pedido: 'PED-1',
      estado: 'CANCELADO',
      cancelado_por: 'PASAJERO',
    });
    const update = pedidos.updateOne.mock.calls[0]?.[1];
    expect(update?.$set).toMatchObject({ estado_pedido: 'CANCELADO', cancelado_por: 'PASAJERO' });
    expect(update?.$set.updated_at).toBeInstanceOf(Date);
  });

  it('rechaza cancelado_por en una transición que no es cancelación', async () => {
    const pedidos = coleccionFalsa();
    const bo = new Pedidos(crearDb({ pedidos }), userContext);
    await expect(
      bo.cambiarEstado({
        codigo_pedido: 'PED-1',
        estado: 'EN_CURSO',
        cancelado_por: 'PASAJERO',
      }),
    ).rejects.toThrow('cancelado_por solo aplica al cancelar');
    expect(pedidos.updateOne).not.toHaveBeenCalled();
  });

  it('asigna el repartidor del JWT sin cambiar el estado y registra la fecha de asignación', async () => {
    const pedidos = coleccionFalsa();
    await new Pedidos(crearDb({ pedidos }), userContext).asignarRepartidor({
      codigo_pedido: 'PED-1',
    });
    const llamada = pedidos.updateOne.mock.calls[0];
    expect(llamada?.[0]).toMatchObject({
      estado_pedido: 'SOLICITADO',
      $or: [{ repartidor_email: { $exists: false } }, { repartidor_email: null }],
      'fechas_embebidas.fecha_asignacion': { $exists: false },
    });
    expect(llamada?.[1].$set).toMatchObject({
      repartidor_email: 'ana@example.com',
      'fechas_embebidas.fecha_asignacion': expect.any(Date),
    });
    expect(llamada?.[1].$set).not.toHaveProperty('estado_pedido');
  });

  it('congela la fecha según la transición y rechaza saltos inválidos', async () => {
    const pedidos = coleccionFalsa();
    const bo = new Pedidos(crearDb({ pedidos }), userContext);
    await bo.cambiarEstado({ codigo_pedido: 'PED-1', estado: 'EN_CURSO' });
    expect(pedidos.updateOne.mock.calls[0]?.[0]).toMatchObject({
      estado_pedido: { $in: ['SOLICITADO'] },
    });
    expect(pedidos.updateOne.mock.calls[0]?.[1].$set).toMatchObject({
      estado_pedido: 'EN_CURSO',
      'fechas_embebidas.fecha_recogida': expect.any(Date),
    });

    await bo.cambiarEstado({ codigo_pedido: 'PED-1', estado: 'COMPLETADO' });
    expect(pedidos.updateOne.mock.calls[1]?.[1].$set).toMatchObject({
      'fechas_embebidas.fecha_entrega': expect.any(Date),
    });

    pedidos.updateOne.mockResolvedValue({ matchedCount: 0, upsertedCount: 0 });
    await expect(
      bo.cambiarEstado({ codigo_pedido: 'PED-2', estado: 'SOLICITADO' }),
    ).rejects.toThrow('transición inválida');
  });

  it('califica un pedido completado, solo una vez y solo su dueño', async () => {
    const pedidos = coleccionFalsa();
    const bo = new Pedidos(crearDb({ pedidos }), userContext);
    pedidos.findOne.mockResolvedValue({
      codigo_pedido: 'PED-1',
      usuario_email: userContext.email,
      estado_pedido: 'COMPLETADO',
    });
    await bo.calificar({
      codigo_pedido: 'PED-1',
      calificacion_pedido: 5,
      calificacion_repartidor: 4,
    });
    expect(pedidos.updateOne.mock.calls[0]?.[1].$set).toMatchObject({
      'calificaciones_embebidas.calificacion_pedido': 5,
      'calificaciones_embebidas.calificacion_repartidor': 4,
    });

    pedidos.updateOne.mockResolvedValue({ matchedCount: 0, upsertedCount: 0 });
    await expect(bo.calificar({ codigo_pedido: 'PED-1', calificacion_pedido: 3 })).rejects.toThrow(
      'Solo se puede calificar',
    );

    pedidos.findOne.mockResolvedValue({
      codigo_pedido: 'PED-2',
      usuario_email: 'otro@example.com',
      estado_pedido: 'COMPLETADO',
    });
    await expect(bo.calificar({ codigo_pedido: 'PED-2', calificacion_pedido: 3 })).rejects.toThrow(
      'otro usuario',
    );
  });

  it('crea comercios propios de delivery con baja lógica activa', async () => {
    const comercios = coleccionFalsa();
    const resultado = await new Comercios(crearDb({ comercios }), userContext).crear({
      nombre: 'Farmacia Central',
      categoria: 'Farmacia',
      entidad_federal: 'Caracas',
      ciudad: 'Caracas',
      zona: 'Centro',
      menu_embebido: [
        { sku: 'FC-1', nombre: 'Vitamina C', categoria: 'Suplementos', precio_usd: '6.5' },
      ],
    });
    expect(resultado.nombre).toBe('Farmacia Central');
    const guardado = comercios.insertOne.mock.calls[0]?.[0] as {
      activo: boolean;
      schemaVersion: number;
      menu_embebido: { precio_usd: Decimal128 }[];
    };
    expect(guardado).toMatchObject({ activo: true, schemaVersion: 2 });
    expect(guardado.menu_embebido[0]?.precio_usd).toBeInstanceOf(Decimal128);
    expect(guardado.menu_embebido[0]?.precio_usd.toString()).toBe('6.50');
  });

  it('deriva el estado del repartidor desde su disponibilidad', async () => {
    const repartidores = coleccionFalsa();
    const bo = new Repartidores(crearDb({ repartidores }), userContext);
    expect(await bo.actualizarDisponibilidad({ disponible: true })).toEqual({
      email: 'ana@example.com',
      disponible: true,
      estado_repartidor: 'DISPONIBLE',
    });
    expect(await bo.actualizarDisponibilidad({ disponible: false })).toMatchObject({
      estado_repartidor: 'OCUPADO',
    });
    expect(repartidores.updateOne.mock.calls[1]?.[1].$set).toMatchObject({
      disponible: false,
      estado_repartidor: 'OCUPADO',
    });
  });

  it('guarda direcciones de entrega keyed por email del usuario', async () => {
    const direcciones = coleccionFalsa();
    const bo = new Direcciones(crearDb({ direcciones_entrega: direcciones }), userContext);
    await bo.agregar({ etiqueta: 'Casa', zona: 'Centro', direccion: 'Av. Principal 1' });
    const update = direcciones.updateOne.mock.calls[0];
    expect(update?.[0]).toEqual({ email: 'ana@example.com' });
    expect(update?.[1].$push).toEqual({
      direcciones: { etiqueta: 'Casa', zona: 'Centro', direccion: 'Av. Principal 1' },
    });
  });

  it('el motor de reflexión registra y ejecuta los nuevos BO de Delivery', async () => {
    const db = crearDb({ pedidos: coleccionFalsa(), comercios: coleccionFalsa() });
    const motor = createSecurity({ db });
    motor.refreshBo();
    for (const clave of [
      'Delivery_Pedidos',
      'Delivery_Comercios',
      'Delivery_Repartidores',
      'Delivery_Direcciones',
    ]) {
      expect([...motor.boMap.keys()]).toContain(clave);
    }
    const data = await motor.executeMethod(
      { subsistema: 'Delivery', clase: 'Comercios', metodo: 'listarActivos' },
      {},
      userContext,
    );
    expect(data).toEqual([]);
  });
});

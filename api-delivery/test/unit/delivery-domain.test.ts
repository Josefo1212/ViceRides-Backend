import { ObjectId } from 'mongodb';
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
  precio_unitario_usd: 5,
  subtotal_usd: 10,
};
const montos = {
  subtotal_items_usd: 10,
  tarifa_envio_usd: 2,
  descuento_usd: 0,
  monto_total_usd: 12,
};
const pago = {
  metodo_pago: 'PAGO_MOVIL' as const,
  moneda: 'USD' as const,
  monto_pagado: 12,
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
      items_embebidos: [item],
      montos_embebidos: montos,
      pago_embebido: pago,
      schemaVersion: 2,
    });
    expect(doc?.created_at).toBeInstanceOf(Date);
    expect(doc?.updated_at).toBeInstanceOf(Date);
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

  it('asigna el repartidor del JWT por defecto y pasa el pedido a EN_CURSO', async () => {
    const pedidos = coleccionFalsa();
    await new Pedidos(crearDb({ pedidos }), userContext).asignarRepartidor({
      codigo_pedido: 'PED-1',
    });
    expect(pedidos.updateOne.mock.calls[0]?.[1].$set).toMatchObject({
      repartidor_email: 'ana@example.com',
      estado_pedido: 'EN_CURSO',
    });
  });

  it('crea comercios propios de delivery con baja lógica activa', async () => {
    const comercios = coleccionFalsa();
    const resultado = await new Comercios(crearDb({ comercios }), userContext).crear({
      nombre: 'Farmacia Central',
      categoria: 'Farmacia',
      entidad_federal: 'Caracas',
      ciudad: 'Caracas',
      zona: 'Centro',
    });
    expect(resultado.nombre).toBe('Farmacia Central');
    expect(comercios.insertOne.mock.calls[0]?.[0]).toMatchObject({
      activo: true,
      schemaVersion: 2,
    });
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

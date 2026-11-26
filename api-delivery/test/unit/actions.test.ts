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

  it('ActionName deriva de las claves del registro', () => {
    const nombre: ActionName = 'GET_DELIVERY_CONTEXT';
    expect(actionSchemas[nombre]).toBeDefined();
    const otro: ActionName = 'CREAR_PEDIDO';
    expect(actionSchemas[otro]).toBeDefined();
  });
});

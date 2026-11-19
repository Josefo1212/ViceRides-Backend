import { describe, expect, it } from 'vitest';
import { actionSchemas, schemaFor, type ActionName } from '../../src/dtos/actions.js';

describe('dtos/actions', () => {
  it('AC-010: el registro cubre GET_MY_CONTEXT', () => {
    expect(Object.keys(actionSchemas)).toContain('GET_MY_CONTEXT');
    expect(schemaFor('GET_MY_CONTEXT')).toBeDefined();
  });

  it('AC-010: una action sin esquema devuelve undefined', () => {
    expect(schemaFor('NO_EXISTE')).toBeUndefined();
  });

  it('AC-010: GET_MY_CONTEXT acepta params vacíos y rechaza campos extra', () => {
    const schema = schemaFor('GET_MY_CONTEXT');
    expect(schema?.safeParse({}).success).toBe(true);
    expect(schema?.safeParse({ extra: 1 }).success).toBe(false);
  });

  it('AC-010: ActionName deriva de las claves del registro', () => {
    const nombre: ActionName = 'GET_MY_CONTEXT';
    expect(actionSchemas[nombre]).toBeDefined();
  });
});

describe('dtos/actions — zona (011)', () => {
  it('FR-009: el registro cubre las 4 actions de zona', () => {
    expect(Object.keys(actionSchemas)).toEqual(
      expect.arrayContaining(['LIST_ZONES', 'CREATE_ZONE', 'EDIT_ZONE', 'SET_ZONE_ACTIVE']),
    );
  });

  it('AC-011: LIST_ZONES acepta {} y rechaza campos extra', () => {
    const schema = schemaFor('LIST_ZONES');
    expect(schema?.safeParse({}).success).toBe(true);
    expect(schema?.safeParse({ cityId: 3, isActive: true, page: 2, pageSize: 50 }).success).toBe(
      true,
    );
    expect(schema?.safeParse({ extra: 1 }).success).toBe(false);
  });

  it('AC-011: LIST_ZONES rechaza pageSize por encima del máximo', () => {
    expect(schemaFor('LIST_ZONES')?.safeParse({ pageSize: 101 }).success).toBe(false);
    expect(schemaFor('LIST_ZONES')?.safeParse({ pageSize: 0 }).success).toBe(false);
  });

  it('AC-011: CREATE_ZONE/EDIT_ZONE rechazan name vacío y cityId no entero', () => {
    expect(schemaFor('CREATE_ZONE')?.safeParse({ cityId: 3, name: 'Bella Vista' }).success).toBe(
      true,
    );
    expect(schemaFor('CREATE_ZONE')?.safeParse({ cityId: 3, name: '' }).success).toBe(false);
    expect(schemaFor('CREATE_ZONE')?.safeParse({ cityId: 1.5, name: 'X' }).success).toBe(false);
    expect(schemaFor('EDIT_ZONE')?.safeParse({ zoneId: 7, name: '' }).success).toBe(false);
  });

  it('AC-011: SET_ZONE_ACTIVE exige zoneId entero e isActive booleano', () => {
    expect(schemaFor('SET_ZONE_ACTIVE')?.safeParse({ zoneId: 7, isActive: false }).success).toBe(
      true,
    );
    expect(schemaFor('SET_ZONE_ACTIVE')?.safeParse({ zoneId: 7, isActive: 'no' }).success).toBe(
      false,
    );
  });
});

const UUID_CONDUCTOR = '11111111-1111-4111-8111-111111111111';
const UUID_USUARIO = '22222222-2222-4222-8222-222222222222';
const UUID_VEHICULO = '33333333-3333-4333-8333-333333333333';

const VEHICULO_VALIDO = {
  driverId: UUID_CONDUCTOR,
  brand: 'Toyota',
  model: 'Corolla',
  year: 2020,
  plate: 'AB123CD',
  color: 'Rojo',
  vehicleType: 'CAR',
};

describe('dtos/actions — flota (012)', () => {
  it('FR-017: el registro cubre las 7 actions de flota', () => {
    expect(Object.keys(actionSchemas)).toEqual(
      expect.arrayContaining([
        'LIST_DRIVERS',
        'CREATE_DRIVER',
        'EDIT_DRIVER',
        'SET_DRIVER_ACTIVE',
        'CREATE_VEHICLE',
        'EDIT_VEHICLE',
        'SET_VEHICLE_ACTIVE',
      ]),
    );
  });

  it('AC-016: LIST_DRIVERS acepta {} y filtros, y rechaza campos extra', () => {
    const schema = schemaFor('LIST_DRIVERS');
    expect(schema?.safeParse({}).success).toBe(true);
    expect(
      schema?.safeParse({
        isActive: true,
        isAvailable: false,
        vehicleType: 'CAR',
        page: 2,
        pageSize: 50,
      }).success,
    ).toBe(true);
    expect(schema?.safeParse({ extra: 1 }).success).toBe(false);
  });

  it('AC-016: LIST_DRIVERS rechaza pageSize por encima del máximo y vehicleType desconocido', () => {
    expect(schemaFor('LIST_DRIVERS')?.safeParse({ pageSize: 101 }).success).toBe(false);
    expect(schemaFor('LIST_DRIVERS')?.safeParse({ pageSize: 0 }).success).toBe(false);
    expect(schemaFor('LIST_DRIVERS')?.safeParse({ vehicleType: 'TRUCK' }).success).toBe(false);
  });

  it('FR-007/AC-016: CREATE_DRIVER exige userId uuid y license no vacía (≤ 30)', () => {
    const schema = schemaFor('CREATE_DRIVER');
    expect(schema?.safeParse({ userId: UUID_USUARIO, license: 'ABC-123' }).success).toBe(true);
    expect(schema?.safeParse({ userId: 'no-uuid', license: 'ABC-123' }).success).toBe(false);
    expect(schema?.safeParse({ userId: UUID_USUARIO, license: '' }).success).toBe(false);
    expect(schema?.safeParse({ userId: UUID_USUARIO, license: 'X'.repeat(31) }).success).toBe(
      false,
    );
    expect(schema?.safeParse({ userId: UUID_USUARIO, license: 'ABC-123', extra: 1 }).success).toBe(
      false,
    );
  });

  it('FR-008: EDIT_DRIVER exige driverId y acepta license/isAvailable opcionales', () => {
    const schema = schemaFor('EDIT_DRIVER');
    expect(schema?.safeParse({ driverId: UUID_CONDUCTOR }).success).toBe(true);
    expect(
      schema?.safeParse({ driverId: UUID_CONDUCTOR, license: 'XYZ', isAvailable: false }).success,
    ).toBe(true);
    expect(schema?.safeParse({ driverId: 'no-uuid' }).success).toBe(false);
    expect(schema?.safeParse({ driverId: UUID_CONDUCTOR, isAvailable: 'no' }).success).toBe(false);
  });

  it('FR-009: SET_DRIVER_ACTIVE exige driverId uuid e isActive booleano', () => {
    expect(
      schemaFor('SET_DRIVER_ACTIVE')?.safeParse({ driverId: UUID_CONDUCTOR, isActive: false })
        .success,
    ).toBe(true);
    expect(
      schemaFor('SET_DRIVER_ACTIVE')?.safeParse({ driverId: UUID_CONDUCTOR, isActive: 'no' })
        .success,
    ).toBe(false);
  });

  it('AC-016: CREATE_VEHICLE exige los datos y rechaza year fuera de rango', () => {
    const schema = schemaFor('CREATE_VEHICLE');
    expect(schema?.safeParse(VEHICULO_VALIDO).success).toBe(true);
    expect(schema?.safeParse({ ...VEHICULO_VALIDO, year: 1979 }).success).toBe(false);
    expect(schema?.safeParse({ ...VEHICULO_VALIDO, year: 2101 }).success).toBe(false);
    expect(schema?.safeParse({ ...VEHICULO_VALIDO, year: 2020.5 }).success).toBe(false);
    expect(schema?.safeParse({ ...VEHICULO_VALIDO, plate: '' }).success).toBe(false);
    expect(schema?.safeParse({ ...VEHICULO_VALIDO, plate: 'X'.repeat(16) }).success).toBe(false);
    expect(schema?.safeParse({ ...VEHICULO_VALIDO, vehicleType: 'TRUCK' }).success).toBe(false);
    expect(schema?.safeParse({ ...VEHICULO_VALIDO, extra: 1 }).success).toBe(false);
  });

  it('FR-012: EDIT_VEHICLE exige vehicleId y acepta el resto opcional', () => {
    const schema = schemaFor('EDIT_VEHICLE');
    expect(schema?.safeParse({ vehicleId: UUID_VEHICULO }).success).toBe(true);
    expect(
      schema?.safeParse({ vehicleId: UUID_VEHICULO, color: 'Azul', vehicleType: 'PICKUP' }).success,
    ).toBe(true);
    expect(schema?.safeParse({ vehicleId: UUID_VEHICULO, year: 1900 }).success).toBe(false);
    expect(schema?.safeParse({ vehicleId: UUID_VEHICULO, vehicleType: 'TRUCK' }).success).toBe(
      false,
    );
  });

  it('FR-013: SET_VEHICLE_ACTIVE exige vehicleId uuid e isActive booleano', () => {
    expect(
      schemaFor('SET_VEHICLE_ACTIVE')?.safeParse({ vehicleId: UUID_VEHICULO, isActive: false })
        .success,
    ).toBe(true);
    expect(
      schemaFor('SET_VEHICLE_ACTIVE')?.safeParse({ vehicleId: UUID_VEHICULO, isActive: 'no' })
        .success,
    ).toBe(false);
  });
});

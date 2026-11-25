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

const TRIP_ID = '44444444-4444-4444-8444-444444444444';
const SOLICITUD_VALIDA = {
  origenZonaId: 3,
  destinoZonaId: 7,
  distanciaKm: 8.5,
};

describe('dtos/actions — viaje (013)', () => {
  it('FR-012: el registro cubre las 4 actions de viaje', () => {
    expect(Object.keys(actionSchemas)).toEqual(
      expect.arrayContaining(['REQUEST_TRIP', 'LIST_MY_TRIPS', 'GET_TRIP', 'CANCEL_TRIP']),
    );
  });

  it('AC-001: REQUEST_TRIP acepta zonas/distancia y defaults implícitos', () => {
    const schema = schemaFor('REQUEST_TRIP');
    expect(schema?.safeParse(SOLICITUD_VALIDA).success).toBe(true);
    expect(
      schema?.safeParse({
        ...SOLICITUD_VALIDA,
        categoria: 'EXECUTIVE',
        moneda: 'USDT',
      }).success,
    ).toBe(true);
  });

  it('AC-005/AC-007: REQUEST_TRIP rechaza zonas iguales y distancia inválida', () => {
    const schema = schemaFor('REQUEST_TRIP');
    expect(schema?.safeParse({ ...SOLICITUD_VALIDA, origenZonaId: 7 }).success).toBe(false);
    expect(schema?.safeParse({ ...SOLICITUD_VALIDA, distanciaKm: 0 }).success).toBe(false);
    expect(schema?.safeParse({ ...SOLICITUD_VALIDA, distanciaKm: 500.01 }).success).toBe(false);
    expect(schema?.safeParse({ ...SOLICITUD_VALIDA, distanciaKm: 8.123 }).success).toBe(false);
    expect(schema?.safeParse({ ...SOLICITUD_VALIDA, origenZonaId: 1.5 }).success).toBe(false);
    expect(
      schema?.safeParse({ ...SOLICITUD_VALIDA, categoria: 'LUXURY', moneda: 'EUR' }).success,
    ).toBe(false);
  });

  it('AC-008: el pasajero nunca entra por params (campo extra → 400)', () => {
    expect(
      schemaFor('REQUEST_TRIP')?.safeParse({
        ...SOLICITUD_VALIDA,
        pasajeroUsuarioId: UUID_USUARIO,
      }).success,
    ).toBe(false);
    expect(schemaFor('LIST_MY_TRIPS')?.safeParse({ pasajeroUsuarioId: UUID_USUARIO }).success).toBe(
      false,
    );
  });

  it('AC-008: LIST_MY_TRIPS acepta {} y filtros, rechaza pageSize > 100 y estado en español', () => {
    const schema = schemaFor('LIST_MY_TRIPS');
    expect(schema?.safeParse({}).success).toBe(true);
    expect(schema?.safeParse({ estado: 'IN_PROGRESS', page: 2, pageSize: 100 }).success).toBe(true);
    expect(schema?.safeParse({ pageSize: 101 }).success).toBe(false);
    expect(schema?.safeParse({ estado: 'SOLICITADO' }).success).toBe(false);
  });

  it('AC-009/AC-010: GET_TRIP y CANCEL_TRIP exigen un uuid', () => {
    for (const action of ['GET_TRIP', 'CANCEL_TRIP']) {
      expect(schemaFor(action)?.safeParse({ tripId: TRIP_ID }).success).toBe(true);
      expect(schemaFor(action)?.safeParse({ tripId: 'no-uuid' }).success).toBe(false);
      expect(schemaFor(action)?.safeParse({}).success).toBe(false);
    }
  });

  it('AC-012: REQUEST_TRIP rechaza un conductorId inyectado (auto-dispatch)', () => {
    expect(
      schemaFor('REQUEST_TRIP')?.safeParse({
        ...SOLICITUD_VALIDA,
        conductorId: UUID_CONDUCTOR,
      }).success,
    ).toBe(false);
  });
});

describe('dtos/actions — ciclo de viaje (014)', () => {
  const NUEVAS = [
    'LIST_MY_DRIVER_TRIPS',
    'START_TRIP',
    'END_TRIP',
    'CANCEL_TRIP_BY_DRIVER',
    'CANCEL_TRIP_BY_SYSTEM',
  ] as const;

  it('FR-014: el registro cubre las 5 actions nuevas', () => {
    for (const action of NUEVAS) {
      expect(Object.keys(actionSchemas), action).toContain(action);
      expect(schemaFor(action), action).toBeDefined();
    }
  });

  it('AC-012: LIST_MY_DRIVER_TRIPS valida estado en inglés, page y pageSize', () => {
    const schema = schemaFor('LIST_MY_DRIVER_TRIPS');
    expect(schema?.safeParse({}).success).toBe(true);
    expect(schema?.safeParse({}).data).toEqual({ page: 1, pageSize: 20 });
    expect(schema?.safeParse({ estado: 'IN_PROGRESS', page: 1000, pageSize: 100 }).success).toBe(
      true,
    );
    expect(schema?.safeParse({ estado: 'EN_CURSO' }).success).toBe(false);
    expect(schema?.safeParse({ page: 1001 }).success).toBe(false);
    expect(schema?.safeParse({ pageSize: 101 }).success).toBe(false);
    expect(schema?.safeParse({ conductorId: UUID_CONDUCTOR }).success).toBe(false);
  });

  it('AC-012: START_TRIP, END_TRIP y CANCEL_TRIP_BY_DRIVER exigen solo tripId uuid', () => {
    for (const action of ['START_TRIP', 'END_TRIP', 'CANCEL_TRIP_BY_DRIVER']) {
      expect(schemaFor(action)?.safeParse({ tripId: TRIP_ID }).success).toBe(true);
      expect(schemaFor(action)?.safeParse({ tripId: 'no-uuid' }).success).toBe(false);
      expect(schemaFor(action)?.safeParse({}).success).toBe(false);
      expect(schemaFor(action)?.safeParse({ tripId: TRIP_ID, reason: 'x' }).success).toBe(false);
    }
  });

  it('AC-012: CANCEL_TRIP_BY_SYSTEM admite reason opcional de hasta 200 caracteres', () => {
    const schema = schemaFor('CANCEL_TRIP_BY_SYSTEM');
    expect(schema?.safeParse({ tripId: TRIP_ID }).success).toBe(true);
    expect(schema?.safeParse({ tripId: TRIP_ID, reason: 'x'.repeat(200) }).success).toBe(true);
    expect(schema?.safeParse({ tripId: TRIP_ID, reason: 'x'.repeat(201) }).success).toBe(false);
    expect(schema?.safeParse({ tripId: 'no-uuid', reason: 'x' }).success).toBe(false);
    expect(schema?.safeParse({ tripId: TRIP_ID, extra: 1 }).success).toBe(false);
  });
});

const PAYMENT_ID = '55555555-5555-4555-8555-555555555555';
const PAGO_VALIDO = {
  tripId: TRIP_ID,
  method: 'TARJETA',
  referencia: 'REF-2026-001',
};

describe('dtos/actions — pagos (015)', () => {
  const NUEVAS = [
    'CREATE_PAYMENT',
    'LIST_MY_PAYMENTS',
    'GET_PAYMENT',
    'CONFIRM_PAYMENT',
    'REJECT_PAYMENT',
  ] as const;

  it('FR-007: el registro cubre las 5 actions de pago', () => {
    for (const action of NUEVAS) {
      expect(Object.keys(actionSchemas), action).toContain(action);
      expect(schemaFor(action), action).toBeDefined();
    }
    const nombre: ActionName = 'CREATE_PAYMENT';
    expect(actionSchemas[nombre]).toBeDefined();
  });

  it('AC-007: CREATE_PAYMENT acepta los cinco métodos y referencia opcional solo en EFECTIVO', () => {
    const schema = schemaFor('CREATE_PAYMENT');
    for (const method of ['PAGO_MOVIL', 'ZELLE', 'EFECTIVO', 'TARJETA', 'BINANCE_PAY']) {
      expect(schema?.safeParse({ ...PAGO_VALIDO, method }).success, method).toBe(true);
    }
    expect(schema?.safeParse({ tripId: TRIP_ID, method: 'EFECTIVO' }).success).toBe(true);
    expect(schema?.safeParse({ ...PAGO_VALIDO, currency: 'USD' }).success).toBe(true);
    expect(
      schema?.safeParse({ ...PAGO_VALIDO, currency: 'VES', tasaCambio: '36.50' }).success,
    ).toBe(true);
  });

  it('AC-007/AC-008: CREATE_PAYMENT rechaza ids, enums y campos extra', () => {
    const schema = schemaFor('CREATE_PAYMENT');
    expect(schema?.safeParse({ ...PAGO_VALIDO, tripId: 'no-uuid' }).success).toBe(false);
    expect(schema?.safeParse({ ...PAGO_VALIDO, tripId: undefined }).success).toBe(false);
    expect(schema?.safeParse({ ...PAGO_VALIDO, method: 'PAYPAL' }).success).toBe(false);
    expect(schema?.safeParse({ ...PAGO_VALIDO, currency: 'EUR' }).success).toBe(false);
    expect(schema?.safeParse({ ...PAGO_VALIDO, pasajeroUsuarioId: TRIP_ID }).success).toBe(false);
    expect(schema?.safeParse({ ...PAGO_VALIDO, montoPagado: '10.00' }).success).toBe(false);
    expect(schema?.safeParse({ ...PAGO_VALIDO, extra: 1 }).success).toBe(false);
  });

  it('AC-008: CREATE_PAYMENT exige referencia salvo en EFECTIVO', () => {
    const schema = schemaFor('CREATE_PAYMENT');
    const sinReferencia = schema?.safeParse({ tripId: TRIP_ID, method: 'TARJETA' });
    expect(sinReferencia?.success).toBe(false);
    expect(sinReferencia?.error?.issues[0]?.message).toBe('REFERENCIA_REQUERIDA');
    expect(schema?.safeParse({ tripId: TRIP_ID, method: 'TARJETA', referencia: '' }).success).toBe(
      false,
    );
    expect(
      schema?.safeParse({ tripId: TRIP_ID, method: 'TARJETA', referencia: 'x'.repeat(61) }).success,
    ).toBe(false);
    expect(schema?.safeParse({ tripId: TRIP_ID, method: 'EFECTIVO', referencia: '' }).success).toBe(
      false,
    );
  });

  it('AC-008: CREATE_PAYMENT exige tasaCambio decimal como cadena solo para VES', () => {
    const schema = schemaFor('CREATE_PAYMENT');
    const sinTasa = schema?.safeParse({ ...PAGO_VALIDO, currency: 'VES' });
    expect(sinTasa?.success).toBe(false);
    expect(sinTasa?.error?.issues[0]?.message).toBe('TASA_CAMBIO_REQUERIDA');
    for (const tasaCambio of ['0', '36.5', '36.5000']) {
      expect(
        schema?.safeParse({ ...PAGO_VALIDO, currency: 'VES', tasaCambio }).success,
        tasaCambio,
      ).toBe(true);
    }
    for (const tasaCambio of ['-1', '1.23456', 'abc', '', 36.5]) {
      expect(
        schema?.safeParse({ ...PAGO_VALIDO, currency: 'VES', tasaCambio }).success,
        String(tasaCambio),
      ).toBe(false);
    }
  });

  it('AC-007: LIST_MY_PAYMENTS pagina con defaults 1/20 y topes 1000/100', () => {
    const schema = schemaFor('LIST_MY_PAYMENTS');
    expect(schema?.safeParse({}).success).toBe(true);
    expect(schema?.safeParse({}).data).toEqual({ page: 1, pageSize: 20 });
    expect(schema?.safeParse({ page: 1000, pageSize: 100 }).success).toBe(true);
    expect(schema?.safeParse({ page: 1001 }).success).toBe(false);
    expect(schema?.safeParse({ pageSize: 101 }).success).toBe(false);
    expect(schema?.safeParse({ page: 0, pageSize: 0 }).success).toBe(false);
    expect(schema?.safeParse({ page: 1.5 }).success).toBe(false);
    expect(schema?.safeParse({ pasajeroUsuarioId: TRIP_ID }).success).toBe(false);
    expect(schema?.safeParse({ extra: 1 }).success).toBe(false);
  });

  it('AC-008: GET_PAYMENT y CONFIRM_PAYMENT exigen solo paymentId uuid', () => {
    for (const action of ['GET_PAYMENT', 'CONFIRM_PAYMENT']) {
      expect(schemaFor(action)?.safeParse({ paymentId: PAYMENT_ID }).success, action).toBe(true);
      expect(schemaFor(action)?.safeParse({ paymentId: 'no-uuid' }).success, action).toBe(false);
      expect(schemaFor(action)?.safeParse({}).success, action).toBe(false);
      expect(
        schemaFor(action)?.safeParse({ paymentId: PAYMENT_ID, reason: 'x' }).success,
        action,
      ).toBe(false);
      expect(
        schemaFor(action)?.safeParse({ paymentId: PAYMENT_ID, extra: 1 }).success,
        action,
      ).toBe(false);
    }
  });

  it('AC-012: REJECT_PAYMENT admite reason opcional de hasta 200 caracteres', () => {
    const schema = schemaFor('REJECT_PAYMENT');
    expect(schema?.safeParse({ paymentId: PAYMENT_ID }).success).toBe(true);
    expect(schema?.safeParse({ paymentId: PAYMENT_ID, reason: 'x'.repeat(200) }).success).toBe(
      true,
    );
    expect(schema?.safeParse({ paymentId: PAYMENT_ID, reason: 'x'.repeat(201) }).success).toBe(
      false,
    );
    expect(schema?.safeParse({ paymentId: 'no-uuid', reason: 'x' }).success).toBe(false);
    expect(schema?.safeParse({ paymentId: PAYMENT_ID, extra: 1 }).success).toBe(false);
  });
});

describe('dtos/actions — calificaciones (016)', () => {
  const NUEVAS = ['RATE_TRIP', 'LIST_MY_RATINGS', 'GET_DRIVER_RATING'] as const;

  it('FR-007: el registro cubre las 3 actions de calificación', () => {
    for (const action of NUEVAS) {
      expect(Object.keys(actionSchemas), action).toContain(action);
      expect(schemaFor(action), action).toBeDefined();
    }
    const nombre: ActionName = 'RATE_TRIP';
    expect(actionSchemas[nombre]).toBeDefined();
  });

  it('AC-005: RATE_TRIP solo acepta nota entera de 1 a 5 con tripId uuid', () => {
    const schema = schemaFor('RATE_TRIP');
    for (const rating of [1, 2, 3, 4, 5]) {
      expect(schema?.safeParse({ tripId: TRIP_ID, rating }).success, String(rating)).toBe(true);
    }
    for (const rating of [0, 6, -1, 3.5, '5', null, undefined]) {
      expect(schema?.safeParse({ tripId: TRIP_ID, rating }).success, String(rating)).toBe(false);
    }
    expect(schema?.safeParse({ tripId: 'no-uuid', rating: 5 }).success).toBe(false);
    expect(schema?.safeParse({ rating: 5 }).success).toBe(false);
    expect(schema?.safeParse({ tripId: TRIP_ID, rating: 5, extra: 1 }).success).toBe(false);
    expect(schema?.safeParse({ tripId: TRIP_ID, rating: 5, idempotencyKey: 'clave' }).success).toBe(
      false,
    );
  });

  it('AC-010: LIST_MY_RATINGS pagina con defaults 1/20 y topes 1000/100', () => {
    const schema = schemaFor('LIST_MY_RATINGS');
    expect(schema?.safeParse({}).data).toEqual({ page: 1, pageSize: 20 });
    expect(schema?.safeParse({ page: 1000, pageSize: 100 }).success).toBe(true);
    for (const params of [
      { page: 0 },
      { pageSize: 0 },
      { page: 1001 },
      { pageSize: 101 },
      { page: 1.5 },
      { pasajeroUsuarioId: TRIP_ID },
      { extra: 1 },
    ]) {
      expect(schema?.safeParse(params).success, JSON.stringify(params)).toBe(false);
    }
  });

  it('AC-011: GET_DRIVER_RATING exige solo driverId uuid', () => {
    const schema = schemaFor('GET_DRIVER_RATING');
    expect(schema?.safeParse({ driverId: TRIP_ID }).success).toBe(true);
    expect(schema?.safeParse({ driverId: 'no-uuid' }).success).toBe(false);
    expect(schema?.safeParse({}).success).toBe(false);
    expect(schema?.safeParse({ driverId: TRIP_ID, extra: 1 }).success).toBe(false);
    expect(schema?.safeParse({ driverId: TRIP_ID, rating: 5 }).success).toBe(false);
  });
});

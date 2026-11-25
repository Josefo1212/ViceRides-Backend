import { describe, expect, it } from 'vitest';
import { Vehiculo } from '../../src/bo/Fleet/Vehiculo.js';
import type { Database } from '../../src/database/Database.js';
import { ErrorNegocio } from '../../src/errors/ErrorNegocio.js';
import type { UserContext } from '../../src/lib/context.js';

const userContext: UserContext = {
  usuarioId: 'u-1',
  email: 'ana@example.com',
  perfiles: [9],
  requestId: 'req-1',
};

const UUID_NULO = '00000000-0000-0000-0000-000000000000';

interface Row {
  [key: string]: unknown;
}

interface FakeResult {
  rows: Row[];
  rowCount: number;
}

type Resolver = (sql: string, params: unknown[]) => FakeResult;

/** `Database` doble: resuelve cada consulta por una subcadena distintiva del SQL. */
const createFakeDb = (resolve: Resolver) => {
  const calls: { sql: string; params: unknown[] }[] = [];
  const client = {
    query: async (sql: string, params: unknown[] = []) => {
      calls.push({ sql, params });
      return resolve(sql, params);
    },
  };
  const db = {
    query: client.query,
    transaction: async (run: (c: typeof client) => Promise<unknown>) => run(client),
  } as unknown as Database;
  return { db, calls };
};

const filaVehiculo = (over: Row = {}): Row => ({
  id: 'v-1',
  conductor_id: 'c-1',
  marca: 'Toyota',
  modelo: 'Corolla',
  anio: 2020,
  placa: 'AB123CD',
  color: 'Rojo',
  tipo_vehiculo: 'CARRO',
  activo: true,
  created_at: new Date('2026-11-19T12:00:00.000Z'),
  updated_at: new Date('2026-11-19T12:00:00.000Z'),
  ...over,
});

interface Mapa {
  conductor?: Row[];
  existeConductor?: Row[];
  existePlaca?: Row[];
  vehiculo?: Row[];
  insertar?: Row[];
  actualizar?: Row[];
  actualizarActivo?: Row[];
  insertarError?: unknown;
  actualizarError?: unknown;
}

const resolver =
  (map: Mapa): Resolver =>
  (sql) => {
    const rows = (r: Row[]): FakeResult => ({ rows: r, rowCount: r.length });
    if (sql.includes('INSERT INTO vehiculo')) {
      if (map.insertarError !== undefined) throw map.insertarError;
      return rows(map.insertar ?? [{ id: 'v-1' }]);
    }
    if (sql.includes('UPDATE vehiculo') && sql.includes('SET activo = $1')) {
      return rows(map.actualizarActivo ?? [{ id: 'v-1' }]);
    }
    if (sql.includes('UPDATE vehiculo')) {
      if (map.actualizarError !== undefined) throw map.actualizarError;
      return rows(map.actualizar ?? [{ id: 'v-1' }]);
    }
    if (sql.includes('WHERE conductor_id = $1')) return rows(map.existeConductor ?? []);
    if (sql.includes('placa = $1 AND id <> $2')) return rows(map.existePlaca ?? []);
    if (sql.includes('FROM vehiculo') && sql.includes('WHERE id = $1')) {
      return rows(map.vehiculo ?? []);
    }
    if (sql.includes('WHERE c.id = $1')) return rows(map.conductor ?? []);
    throw new Error(`SQL no contemplado por el doble: ${sql}`);
  };

describe('bo/Fleet/Vehiculo.crearVehiculo', () => {
  it('AC-010: valida el conductor, normaliza la placa a mayúsculas e inserta', async () => {
    const { db, calls } = createFakeDb(
      resolver({
        conductor: [{ id: 'c-1' }],
        existeConductor: [],
        existePlaca: [],
        insertar: [{ id: 'v-1' }],
        vehiculo: [filaVehiculo()],
      }),
    );
    const vehiculo = await new Vehiculo(db, userContext).crearVehiculo({
      driverId: 'c-1',
      brand: 'Toyota',
      model: 'Corolla',
      year: 2020,
      plate: 'ab123cd',
      color: 'Rojo',
      vehicleType: 'CAR',
    });

    expect(vehiculo).toEqual({
      id: 'v-1',
      driverId: 'c-1',
      brand: 'Toyota',
      model: 'Corolla',
      year: 2020,
      plate: 'AB123CD',
      color: 'Rojo',
      vehicleType: 'CAR',
      isActive: true,
      createdAt: '2026-11-19T12:00:00.000Z',
      updatedAt: '2026-11-19T12:00:00.000Z',
    });
    const insert = calls.find((c) => c.sql.includes('INSERT INTO vehiculo'));
    expect(insert?.params).toEqual(['c-1', 'Toyota', 'Corolla', 2020, 'AB123CD', 'Rojo', 'CARRO']);
    const existePlaca = calls.find((c) => c.sql.includes('placa = $1 AND id <> $2'));
    expect(existePlaca?.params).toEqual(['AB123CD', UUID_NULO]);
  });

  it('FR-010: traduce el enum de la BD al de la API (CAMIONETA → PICKUP)', async () => {
    const { db } = createFakeDb(
      resolver({
        conductor: [{ id: 'c-1' }],
        insertar: [{ id: 'v-1' }],
        vehiculo: [filaVehiculo({ tipo_vehiculo: 'CAMIONETA' })],
      }),
    );
    const vehiculo = await new Vehiculo(db, userContext).crearVehiculo({
      driverId: 'c-1',
      brand: 'Ford',
      model: 'F-150',
      year: 2021,
      plate: 'XY9',
      color: 'Negro',
      vehicleType: 'PICKUP',
    });
    expect(vehiculo.vehicleType).toBe('PICKUP');
  });

  it('AC-010: conductor inexistente → NOT_FOUND y no inserta', async () => {
    const { db, calls } = createFakeDb(resolver({ conductor: [] }));
    await expect(
      new Vehiculo(db, userContext).crearVehiculo({
        driverId: 'c-x',
        brand: 'Toyota',
        model: 'Corolla',
        year: 2020,
        plate: 'AB123CD',
        color: 'Rojo',
        vehicleType: 'CAR',
      }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect(calls.some((c) => c.sql.includes('INSERT INTO vehiculo'))).toBe(false);
  });

  it('AC-011: el conductor ya tiene vehículo (1:1) → CONFLICT y no inserta', async () => {
    const { db, calls } = createFakeDb(
      resolver({ conductor: [{ id: 'c-1' }], existeConductor: [{ id: 'v-9' }] }),
    );
    await expect(
      new Vehiculo(db, userContext).crearVehiculo({
        driverId: 'c-1',
        brand: 'Toyota',
        model: 'Corolla',
        year: 2020,
        plate: 'AB123CD',
        color: 'Rojo',
        vehicleType: 'CAR',
      }),
    ).rejects.toMatchObject({ code: 'CONFLICT' });
    expect(calls.some((c) => c.sql.includes('INSERT INTO vehiculo'))).toBe(false);
  });

  it('AC-012: placa ya usada → CONFLICT y no inserta', async () => {
    const { db, calls } = createFakeDb(
      resolver({ conductor: [{ id: 'c-1' }], existeConductor: [], existePlaca: [{ id: 'v-9' }] }),
    );
    await expect(
      new Vehiculo(db, userContext).crearVehiculo({
        driverId: 'c-1',
        brand: 'Toyota',
        model: 'Corolla',
        year: 2020,
        plate: 'AB123CD',
        color: 'Rojo',
        vehicleType: 'CAR',
      }),
    ).rejects.toMatchObject({ code: 'CONFLICT' });
    expect(calls.some((c) => c.sql.includes('INSERT INTO vehiculo'))).toBe(false);
  });

  it('AC-012: violación de unicidad (23505) → CONFLICT', async () => {
    const { db } = createFakeDb(
      resolver({ conductor: [{ id: 'c-1' }], insertarError: { code: '23505' } }),
    );
    await expect(
      new Vehiculo(db, userContext).crearVehiculo({
        driverId: 'c-1',
        brand: 'Toyota',
        model: 'Corolla',
        year: 2020,
        plate: 'AB123CD',
        color: 'Rojo',
        vehicleType: 'CAR',
      }),
    ).rejects.toMatchObject({ code: 'CONFLICT' });
  });
});

describe('bo/Fleet/Vehiculo.editarVehiculo', () => {
  it('AC-013: mezcla solo los campos presentes y avanza updated_at', async () => {
    const { db, calls } = createFakeDb(
      resolver({ vehiculo: [filaVehiculo()], actualizar: [{ id: 'v-1' }] }),
    );
    await new Vehiculo(db, userContext).editarVehiculo({ vehicleId: 'v-1', color: 'Azul' });

    const update = calls.find((c) => c.sql.includes('SET marca = $1'));
    expect(update?.params).toEqual(['Toyota', 'Corolla', 2020, 'AB123CD', 'Azul', 'CARRO', 'v-1']);
    expect(update?.sql).toContain('updated_at = now()');
  });

  it('AC-013: vehículo inexistente → NOT_FOUND', async () => {
    const { db } = createFakeDb(resolver({ vehiculo: [] }));
    await expect(
      new Vehiculo(db, userContext).editarVehiculo({ vehicleId: 'v-x', color: 'Azul' }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('AC-012: placa de otro vehículo → CONFLICT', async () => {
    const { db, calls } = createFakeDb(
      resolver({ vehiculo: [filaVehiculo()], existePlaca: [{ id: 'v-9' }] }),
    );
    await expect(
      new Vehiculo(db, userContext).editarVehiculo({ vehicleId: 'v-1', plate: 'zz999zz' }),
    ).rejects.toMatchObject({ code: 'CONFLICT' });
    const existePlaca = calls.find((c) => c.sql.includes('placa = $1 AND id <> $2'));
    expect(existePlaca?.params).toEqual(['ZZ999ZZ', 'v-1']);
    expect(calls.some((c) => c.sql.includes('UPDATE vehiculo'))).toBe(false);
  });
});

describe('bo/Fleet/Vehiculo.cambiarEstadoVehiculo', () => {
  it('AC-014: cambia la bandera sin borrar la fila (baja lógica)', async () => {
    const { db, calls } = createFakeDb(
      resolver({ vehiculo: [filaVehiculo()], actualizarActivo: [{ id: 'v-1' }] }),
    );
    await new Vehiculo(db, userContext).cambiarEstadoVehiculo({
      vehicleId: 'v-1',
      isActive: false,
    });

    expect(calls.some((c) => /DELETE/i.test(c.sql))).toBe(false);
    const update = calls.find(
      (c) => c.sql.includes('UPDATE vehiculo') && c.sql.includes('SET activo'),
    );
    expect(update?.params).toEqual([false, 'v-1']);
  });

  it('AC-014: es idempotente sin reescribir si el estado no cambia', async () => {
    const { db, calls } = createFakeDb(resolver({ vehiculo: [filaVehiculo({ activo: false })] }));
    const vehiculo = await new Vehiculo(db, userContext).cambiarEstadoVehiculo({
      vehicleId: 'v-1',
      isActive: false,
    });

    expect(vehiculo).toMatchObject({ id: 'v-1', isActive: false });
    expect(calls.some((c) => c.sql.includes('UPDATE vehiculo'))).toBe(false);
  });

  it('AC-014: vehículo inexistente → NOT_FOUND', async () => {
    const { db } = createFakeDb(resolver({ vehiculo: [] }));
    await expect(
      new Vehiculo(db, userContext).cambiarEstadoVehiculo({ vehicleId: 'v-x', isActive: false }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});

describe('ErrorNegocio', () => {
  it('los errores del BO son ErrorNegocio con su código estable', async () => {
    const { db } = createFakeDb(resolver({ vehiculo: [] }));
    await expect(
      new Vehiculo(db, userContext).editarVehiculo({ vehicleId: 'v-x' }),
    ).rejects.toBeInstanceOf(ErrorNegocio);
  });
});

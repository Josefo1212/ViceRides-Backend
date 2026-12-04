import { describe, expect, it } from 'vitest';
import { Zona } from '../../src/bo/Trips/Zona.js';
import type { Database } from '../../src/database/Database.js';
import { ErrorNegocio } from '../../src/errors/ErrorNegocio.js';
import type { UserContext } from '../../src/lib/context.js';

const userContext: UserContext = {
  usuarioId: 'u-1',
  email: 'ana@example.com',
  perfiles: [9],
  requestId: 'req-1',
};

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

const fila = (overrides: Partial<Row> = {}): Row => ({
  id: 7,
  nombre: 'Bella Vista',
  ciudad_id: 3,
  ciudad: 'Maracaibo',
  entidad_federal_id: 1,
  entidad_federal: 'Zulia',
  activo: true,
  created_at: new Date('2026-11-19T12:00:00.000Z'),
  updated_at: new Date('2026-11-19T12:00:00.000Z'),
  ...overrides,
});

/** Resolutor que distingue las consultas por su SQL. */
const resolver = (map: {
  listar?: Row[];
  total?: number;
  zona?: Row[];
  ciudad?: Row[];
  existe?: Row[];
  insertar?: Row[];
  actualizar?: Row[];
}): Resolver => {
  return (sql) => {
    const rows = (r: Row[]): FakeResult => ({ rows: r, rowCount: r.length });
    if (sql.includes('count(*)::int AS total')) return rows([{ total: map.total ?? 0 }]);
    if (sql.includes('ORDER BY ef.nombre, c.nombre, z.nombre')) return rows(map.listar ?? []);
    if (sql.includes('id <> $3')) return rows(map.existe ?? []);
    if (sql.includes('INSERT INTO zona')) return rows(map.insertar ?? [{ id: 7 }]);
    if (sql.includes('SET nombre = $1')) return rows(map.actualizar ?? [{ id: 7 }]);
    if (sql.includes('SET activo = $1')) return rows(map.actualizar ?? [{ id: 7 }]);
    if (sql.includes('WHERE z.id = $1')) return rows(map.zona ?? []);
    if (sql.includes('FROM ciudad')) return rows(map.ciudad ?? []);
    throw new Error(`SQL no contemplado por el doble: ${sql}`);
  };
};

describe('bo/Trips/Zona.listarZonas', () => {
  it('AC-002: sin filtros usa page=1/pageSize=20 y devuelve total', async () => {
    const { db, calls } = createFakeDb(resolver({ listar: [fila()], total: 42 }));
    const data = await new Zona(db, userContext).listarZonas();

    expect(data).toEqual({
      page: 1,
      pageSize: 20,
      total: 42,
      items: [
        {
          id: 7,
          name: 'Bella Vista',
          cityId: 3,
          cityName: 'Maracaibo',
          stateId: 1,
          stateName: 'Zulia',
          lat: null,
          lng: null,
          isActive: true,
          createdAt: '2026-11-19T12:00:00.000Z',
          updatedAt: '2026-11-19T12:00:00.000Z',
        },
      ],
    });
    const listar = calls.find((c) => c.sql.includes('ORDER BY ef.nombre'));
    expect(listar?.params).toEqual([null, null, 20, 0]);
  });

  it('AC-003: calcula el desplazamiento desde page/pageSize y pasa los filtros', async () => {
    const { db, calls } = createFakeDb(resolver({ total: 0 }));
    await new Zona(db, userContext).listarZonas({
      cityId: 3,
      isActive: false,
      page: 3,
      pageSize: 5,
    });

    const listar = calls.find((c) => c.sql.includes('ORDER BY ef.nombre'));
    expect(listar?.params).toEqual([3, false, 5, 10]);
    const contar = calls.find((c) => c.sql.includes('count(*)::int AS total'));
    expect(contar?.params).toEqual([3, false]);
  });
});

describe('bo/Trips/Zona.crearZona', () => {
  it('AC-005: ciudad inexistente → NOT_FOUND y no inserta', async () => {
    const { db, calls } = createFakeDb(resolver({ ciudad: [] }));
    await expect(
      new Zona(db, userContext).crearZona({ cityId: 99, name: 'X' }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect(calls.some((c) => c.sql.includes('INSERT INTO zona'))).toBe(false);
  });

  it('AC-006: nombre duplicado en la ciudad → CONFLICT y no inserta', async () => {
    const { db, calls } = createFakeDb(resolver({ ciudad: [{ id: 3 }], existe: [{ id: 9 }] }));
    await expect(
      new Zona(db, userContext).crearZona({ cityId: 3, name: 'Bella Vista' }),
    ).rejects.toMatchObject({ code: 'CONFLICT' });
    expect(calls.some((c) => c.sql.includes('INSERT INTO zona'))).toBe(false);
  });

  it('AC-004: inserta y devuelve la zona creada con su ciudad/estado', async () => {
    const { db } = createFakeDb(
      resolver({ ciudad: [{ id: 3 }], existe: [], insertar: [{ id: 7 }], zona: [fila()] }),
    );
    const zona = await new Zona(db, userContext).crearZona({ cityId: 3, name: 'Bella Vista' });
    expect(zona).toMatchObject({
      id: 7,
      name: 'Bella Vista',
      cityName: 'Maracaibo',
      isActive: true,
    });
  });
});

describe('bo/Trips/Zona.editarZona', () => {
  it('AC-007: zona inexistente → NOT_FOUND', async () => {
    const { db } = createFakeDb(resolver({ zona: [] }));
    await expect(
      new Zona(db, userContext).editarZona({ zoneId: 99, name: 'X' }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('AC-008: nombre de otra zona → CONFLICT', async () => {
    const { db } = createFakeDb(resolver({ zona: [fila()], existe: [{ id: 9 }] }));
    await expect(
      new Zona(db, userContext).editarZona({ zoneId: 7, name: 'Sambil' }),
    ).rejects.toMatchObject({ code: 'CONFLICT' });
  });

  it('AC-007: renombra y devuelve la zona actualizada', async () => {
    const { db } = createFakeDb(resolver({ zona: [fila()], existe: [], actualizar: [{ id: 7 }] }));
    const zona = await new Zona(db, userContext).editarZona({ zoneId: 7, name: 'Sambil' });
    expect(zona).toMatchObject({ id: 7, name: 'Bella Vista' });
  });
});

describe('bo/Trips/Zona.cambiarEstadoZona', () => {
  it('AC-009: zona inexistente → NOT_FOUND', async () => {
    const { db } = createFakeDb(resolver({ zona: [] }));
    await expect(
      new Zona(db, userContext).cambiarEstadoZona({ zoneId: 99, isActive: false }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('AC-009: cambia la bandera sin borrar la fila (baja lógica)', async () => {
    const { db, calls } = createFakeDb(resolver({ zona: [fila()], actualizar: [{ id: 7 }] }));
    await new Zona(db, userContext).cambiarEstadoZona({ zoneId: 7, isActive: false });
    expect(calls.some((c) => /DELETE/i.test(c.sql))).toBe(false);
    const update = calls.find((c) => c.sql.includes('SET activo = $1'));
    expect(update?.params).toEqual([false, 7]);
  });

  it('es idempotente: si el estado no cambia, no reescribe', async () => {
    const { db, calls } = createFakeDb(resolver({ zona: [fila({ activo: false })] }));
    const zona = await new Zona(db, userContext).cambiarEstadoZona({ zoneId: 7, isActive: false });
    expect(zona).toMatchObject({ id: 7, isActive: false });
    expect(calls.some((c) => c.sql.includes('SET activo = $1'))).toBe(false);
  });
});

describe('ErrorNegocio', () => {
  it('los errores del BO son ErrorNegocio con su código estable', async () => {
    const { db } = createFakeDb(resolver({ ciudad: [] }));
    await expect(
      new Zona(db, userContext).crearZona({ cityId: 1, name: 'X' }),
    ).rejects.toBeInstanceOf(ErrorNegocio);
  });
});

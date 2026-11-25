import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Conductor } from '../../src/bo/Fleet/Conductor.js';
import type { Database } from '../../src/database/Database.js';
import { ErrorNegocio } from '../../src/errors/ErrorNegocio.js';
import type { UserContext } from '../../src/lib/context.js';
import { setIdentityPort, type IdentityPort, type PersonaContext } from '../../src/lib/identity.js';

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

const PERSONA: PersonaContext = {
  personaId: 'p-1',
  userId: 'u-1',
  email: 'ana@example.com',
  fullName: 'Ana Pérez',
  active: true,
  ciudadId: 7,
};

// Puerto de identidad falso (proceso-global): se registra por prueba.
let llamadasPersonas: string[][] = [];
let llamadasUsuario: string[] = [];
let fallaIdentidad = false;
let contextoUsuario: (PersonaContext & { found: boolean }) | undefined;

const puerto: IdentityPort = {
  getUserContext: async (userId) => {
    llamadasUsuario.push(userId);
    if (fallaIdentidad) throw new Error('auth caído');
    return contextoUsuario;
  },
  getPersonasContext: async (personaIds) => {
    llamadasPersonas.push(personaIds);
    if (fallaIdentidad) throw new Error('auth caído');
    return personaIds
      .map((id) => (id === PERSONA.personaId ? PERSONA : undefined))
      .filter((p): p is PersonaContext => p !== undefined);
  },
};

beforeEach(() => {
  llamadasPersonas = [];
  llamadasUsuario = [];
  fallaIdentidad = false;
  contextoUsuario = { found: true, ...PERSONA };
  setIdentityPort(puerto);
});

afterEach(() => {
  setIdentityPort(undefined);
});

const filaConductor = (over: Row = {}): Row => ({
  id: 'c-1',
  persona_id: 'p-1',
  licencia: 'ABC-123',
  disponible: true,
  activo: true,
  calificacion_promedio: '5.00',
  created_at: new Date('2026-11-19T12:00:00.000Z'),
  updated_at: new Date('2026-11-19T12:00:00.000Z'),
  vehiculo_id: null,
  marca: null,
  modelo: null,
  anio: null,
  placa: null,
  color: null,
  tipo_vehiculo: null,
  vehiculo_activo: null,
  vehiculo_created_at: null,
  vehiculo_updated_at: null,
  ...over,
});

const filaConVehiculo = (over: Row = {}): Row =>
  filaConductor({
    vehiculo_id: 'v-1',
    marca: 'Toyota',
    modelo: 'Corolla',
    anio: 2020,
    placa: 'AB123CD',
    color: 'Rojo',
    tipo_vehiculo: 'CARRO',
    vehiculo_activo: true,
    vehiculo_created_at: new Date('2026-11-19T12:00:00.000Z'),
    vehiculo_updated_at: new Date('2026-11-19T12:00:00.000Z'),
    ...over,
  });

interface Mapa {
  listar?: Row[];
  total?: number;
  conductor?: Row[];
  existePersona?: Row[];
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
    if (sql.includes('count(*)::int AS total')) return rows([{ total: map.total ?? 0 }]);
    if (sql.includes('ORDER BY c.created_at DESC, c.id')) return rows(map.listar ?? []);
    if (sql.includes('UPDATE conductor') && sql.includes('SET activo = $1')) {
      return rows(map.actualizarActivo ?? [{ id: 'c-1' }]);
    }
    if (sql.includes('UPDATE conductor')) {
      if (map.actualizarError !== undefined) throw map.actualizarError;
      return rows(map.actualizar ?? [{ id: 'c-1' }]);
    }
    if (sql.includes('INSERT INTO conductor')) {
      if (map.insertarError !== undefined) throw map.insertarError;
      return rows(map.insertar ?? [{ id: 'c-1' }]);
    }
    if (sql.includes('WHERE persona_id = $1')) return rows(map.existePersona ?? []);
    if (sql.includes('WHERE c.id = $1')) return rows(map.conductor ?? []);
    throw new Error(`SQL no contemplado por el doble: ${sql}`);
  };

describe('bo/Fleet/Conductor.listarConductores', () => {
  it('AC-001: sin filtros usa page=1/pageSize=20, resuelve la identidad en lote y arma el vehículo', async () => {
    const { db, calls } = createFakeDb(resolver({ listar: [filaConVehiculo()], total: 42 }));
    const data = await new Conductor(db, userContext).listarConductores();

    expect(data).toEqual({
      page: 1,
      pageSize: 20,
      total: 42,
      items: [
        {
          id: 'c-1',
          personaId: 'p-1',
          userId: 'u-1',
          email: 'ana@example.com',
          fullName: 'Ana Pérez',
          license: 'ABC-123',
          isAvailable: true,
          isActive: true,
          averageRating: 5,
          createdAt: '2026-11-19T12:00:00.000Z',
          updatedAt: '2026-11-19T12:00:00.000Z',
          vehicle: {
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
          },
        },
      ],
    });
    // NFR-006: una sola llamada al puerto por página (sin N+1).
    expect(llamadasPersonas).toHaveLength(1);
    expect(llamadasPersonas[0]).toEqual(['p-1']);
    const listar = calls.find((c) => c.sql.includes('ORDER BY c.created_at DESC, c.id'));
    expect(listar?.params).toEqual([null, null, null, 20, 0]);
  });

  it('AC-002: traduce los filtros y el tipo de vehículo (API → enum de la BD)', async () => {
    const { db, calls } = createFakeDb(resolver({ total: 0 }));
    await new Conductor(db, userContext).listarConductores({
      isActive: false,
      isAvailable: true,
      vehicleType: 'MOTORCYCLE',
      page: 3,
      pageSize: 5,
    });

    const listar = calls.find((c) => c.sql.includes('ORDER BY c.created_at DESC, c.id'));
    expect(listar?.params).toEqual([false, true, 'MOTO', 5, 10]);
    const contar = calls.find((c) => c.sql.includes('count(*)::int AS total'));
    expect(contar?.params).toEqual([false, true, 'MOTO']);
  });

  it('AC-001: un personaId sin contexto deja la identidad vacía (nunca rompe la página)', async () => {
    const { db } = createFakeDb(
      resolver({ listar: [filaConductor({ persona_id: 'p-x' })], total: 1 }),
    );
    const data = await new Conductor(db, userContext).listarConductores();
    expect(data.items[0]).toMatchObject({ personaId: 'p-x', userId: '', email: '', fullName: '' });
  });

  it('NFR-006: si el puerto falla, degrada con 503', async () => {
    fallaIdentidad = true;
    const { db } = createFakeDb(resolver({ listar: [filaConductor()], total: 1 }));
    await expect(new Conductor(db, userContext).listarConductores()).rejects.toMatchObject({
      code: 'SERVICE_UNAVAILABLE',
    });
  });

  it('NFR-006: una página vacía no llama al puerto', async () => {
    const { db } = createFakeDb(resolver({ listar: [], total: 0 }));
    await new Conductor(db, userContext).listarConductores();
    expect(llamadasPersonas).toHaveLength(0);
  });
});

describe('bo/Fleet/Conductor.crearConductor', () => {
  it('AC-004: resuelve la identidad, inserta y devuelve el conductor activo/disponible', async () => {
    const { db, calls } = createFakeDb(
      resolver({ existePersona: [], insertar: [{ id: 'c-1' }], conductor: [filaConductor()] }),
    );
    const driver = await new Conductor(db, userContext).crearConductor({
      userId: 'u-1',
      license: 'ABC-123',
    });

    expect(driver).toMatchObject({
      id: 'c-1',
      personaId: 'p-1',
      userId: 'u-1',
      email: 'ana@example.com',
      fullName: 'Ana Pérez',
      license: 'ABC-123',
      isActive: true,
      isAvailable: true,
      vehicle: null,
    });
    expect(llamadasUsuario).toEqual(['u-1']);
    expect(llamadasPersonas).toHaveLength(0);
    const insert = calls.find((c) => c.sql.includes('INSERT INTO conductor'));
    expect(insert?.params).toEqual(['p-1', 'ABC-123']);
  });

  it('AC-005: userId inexistente → NOT_FOUND y no inserta', async () => {
    contextoUsuario = undefined;
    const { db, calls } = createFakeDb(resolver({}));
    await expect(
      new Conductor(db, userContext).crearConductor({ userId: 'u-x', license: 'X' }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect(calls.some((c) => c.sql.includes('INSERT INTO conductor'))).toBe(false);
  });

  it('AC-006: la persona ya es conductor → CONFLICT y no inserta', async () => {
    const { db, calls } = createFakeDb(resolver({ existePersona: [{ id: 'c-9' }] }));
    await expect(
      new Conductor(db, userContext).crearConductor({ userId: 'u-1', license: 'X' }),
    ).rejects.toMatchObject({ code: 'CONFLICT' });
    expect(calls.some((c) => c.sql.includes('INSERT INTO conductor'))).toBe(false);
  });

  it('AC-007: licencia duplicada (23505) → CONFLICT', async () => {
    const { db } = createFakeDb(resolver({ existePersona: [], insertarError: { code: '23505' } }));
    await expect(
      new Conductor(db, userContext).crearConductor({ userId: 'u-1', license: 'ABC-123' }),
    ).rejects.toMatchObject({ code: 'CONFLICT' });
  });

  it('usuario inactivo → CONFLICT y no inserta', async () => {
    contextoUsuario = { found: true, ...PERSONA, active: false };
    const { db, calls } = createFakeDb(resolver({}));
    await expect(
      new Conductor(db, userContext).crearConductor({ userId: 'u-1', license: 'X' }),
    ).rejects.toMatchObject({ code: 'CONFLICT' });
    expect(calls.some((c) => c.sql.includes('INSERT INTO conductor'))).toBe(false);
  });

  it('NFR-006: si el puerto falla, degrada con 503', async () => {
    fallaIdentidad = true;
    const { db } = createFakeDb(resolver({}));
    await expect(
      new Conductor(db, userContext).crearConductor({ userId: 'u-1', license: 'X' }),
    ).rejects.toMatchObject({ code: 'SERVICE_UNAVAILABLE' });
  });
});

describe('bo/Fleet/Conductor.editarConductor', () => {
  it('AC-008: mezcla solo los campos presentes y avanza updated_at', async () => {
    const { db, calls } = createFakeDb(
      resolver({ conductor: [filaConductor()], actualizar: [{ id: 'c-1' }] }),
    );
    const driver = await new Conductor(db, userContext).editarConductor({
      driverId: 'c-1',
      license: 'XYZ-999',
    });

    expect(driver).toMatchObject({ id: 'c-1', userId: 'u-1', fullName: 'Ana Pérez' });
    const update = calls.find((c) => c.sql.includes('SET licencia = $1'));
    // `isAvailable` no viene → conserva el valor actual (true).
    expect(update?.params).toEqual(['XYZ-999', true, 'c-1']);
    expect(update?.sql).toContain('updated_at = now()');
  });

  it('AC-008: conductor inexistente → NOT_FOUND', async () => {
    const { db } = createFakeDb(resolver({ conductor: [] }));
    await expect(
      new Conductor(db, userContext).editarConductor({ driverId: 'c-x', license: 'X' }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('AC-007: licencia duplicada (23505) → CONFLICT', async () => {
    const { db } = createFakeDb(
      resolver({ conductor: [filaConductor()], actualizarError: { code: '23505' } }),
    );
    await expect(
      new Conductor(db, userContext).editarConductor({ driverId: 'c-1', license: 'XYZ-999' }),
    ).rejects.toMatchObject({ code: 'CONFLICT' });
  });
});

describe('bo/Fleet/Conductor.cambiarEstadoConductor', () => {
  it('AC-009: cambia la bandera sin borrar la fila (baja lógica)', async () => {
    const { db, calls } = createFakeDb(
      resolver({ conductor: [filaConductor()], actualizarActivo: [{ id: 'c-1' }] }),
    );
    await new Conductor(db, userContext).cambiarEstadoConductor({
      driverId: 'c-1',
      isActive: false,
    });

    expect(calls.some((c) => /DELETE/i.test(c.sql))).toBe(false);
    const update = calls.find(
      (c) => c.sql.includes('UPDATE conductor') && c.sql.includes('SET activo'),
    );
    expect(update?.params).toEqual([false, 'c-1']);
  });

  it('AC-009: es idempotente sin reescribir si el estado no cambia', async () => {
    const { db, calls } = createFakeDb(resolver({ conductor: [filaConductor({ activo: false })] }));
    const driver = await new Conductor(db, userContext).cambiarEstadoConductor({
      driverId: 'c-1',
      isActive: false,
    });

    expect(driver).toMatchObject({ id: 'c-1', isActive: false });
    expect(calls.some((c) => c.sql.includes('UPDATE conductor'))).toBe(false);
  });

  it('AC-009: conductor inexistente → NOT_FOUND', async () => {
    const { db } = createFakeDb(resolver({ conductor: [] }));
    await expect(
      new Conductor(db, userContext).cambiarEstadoConductor({ driverId: 'c-x', isActive: false }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});

describe('ErrorNegocio', () => {
  it('los errores del BO son ErrorNegocio con su código estable', async () => {
    const { db } = createFakeDb(resolver({ conductor: [] }));
    await expect(
      new Conductor(db, userContext).editarConductor({ driverId: 'c-x' }),
    ).rejects.toBeInstanceOf(ErrorNegocio);
  });
});

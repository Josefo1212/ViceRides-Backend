import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../../src/app.js';
import { loadConfig } from '../../src/config/env.js';
import { Database } from '../../src/database/Database.js';
import { createAuthClient, type AuthClient } from '../../src/grpc/AuthClient.js';
import { createCacheClient, type CacheClient } from '../../src/grpc/CacheClient.js';
import { createLogger } from '../../src/lib/logger.js';
import { createJwtVerifier, type JwtVerifier } from '../../src/services/JwtVerifier.js';
import { startAuthDouble, type AuthDouble, type AuthDoubleUser } from '../support/auth.js';
import { permissionKey, startCacheDouble, type CacheDouble } from '../support/cache.js';

const ADMIN_USER_ID = '22222222-2222-2222-2222-222222222222';
const ADMIN_EMAIL = 'flota-admin@example.com';

const PERFILES = [
  'Pasajero',
  'ClienteDelivery',
  'Conductor',
  'Repartidor',
  'Comercio',
  'OperadorFlota',
  'Soporte',
  'Auditor',
  'Superusuario',
] as const;

const PERFILES_LISTAN = ['Superusuario', 'OperadorFlota', 'Soporte', 'Auditor'] as const;
const PERFILES_ADMIN = ['Superusuario', 'OperadorFlota'] as const;
const METODOS_CONDUCTOR_ADMIN = ['crearConductor', 'editarConductor', 'cambiarEstadoConductor'];
const METODOS_VEHICULO_ADMIN = ['crearVehiculo', 'editarVehiculo', 'cambiarEstadoVehiculo'];

interface PersonaFixture {
  readonly personaId: string;
  readonly userId: string;
  readonly email: string;
  readonly fullName: string;
}

interface DriverItem {
  id: string;
  personaId: string;
  userId: string;
  email: string;
  fullName: string;
  license: string;
  isAvailable: boolean;
  isActive: boolean;
  averageRating: number;
  createdAt: string;
  updatedAt: string;
  vehicle: VehicleItem | null;
}

interface VehicleItem {
  id: string;
  driverId: string;
  brand: string;
  model: string;
  year: number;
  plate: string;
  color: string;
  vehicleType: string;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

const nuevaPlaca = (): string => `P${randomUUID().replace(/-/g, '').slice(0, 10).toUpperCase()}`;

/**
 * Integración de las siete `actions` de flota (spec 012) contra la BD de
 * desarrollo (Neon, ADR-0001) con **dobles gRPC reales en proceso** (NFR-005):
 * `auth-service` sirve el JWKS y resuelve la identidad, `cache-service`
 * resuelve/autoriza la `action`. Un **fixture de persona** (creado por la propia
 * prueba, con cédula/email únicos) alimenta el doble de identidad; `api-viajes`
 * nunca escribe `persona`/`usuario` (Art. 1.3).
 */
describe('flota — POST /execute (integración)', () => {
  let db: Database;
  let authDouble: AuthDouble;
  let cacheDouble: CacheDouble;
  let auth: AuthClient;
  let cache: CacheClient;
  let jwtVerifier: JwtVerifier;
  let app: ReturnType<typeof buildApp>;

  let perfilPorNombre: Map<string, number>;
  const personas: PersonaFixture[] = [];
  let estadoId: number;
  let ciudadId: number;

  // Conductores/vehículos de la fixture (creados en beforeAll).
  let conductorDisponible: DriverItem;
  let conductorNoDisponible: DriverItem;
  let conductorInactivo: DriverItem;
  let vehiculoDisponible: VehicleItem;
  let vehiculoNoDisponible: VehicleItem;

  const logger = (): ReturnType<typeof createLogger> =>
    createLogger({ level: 'silent', serviceName: 'api-viajes-test' });

  beforeAll(async () => {
    const config = loadConfig();
    db = new Database(config);

    const perfiles = await db.query<{ id: number; nombre_perfil: string }>(
      `SELECT id, nombre_perfil FROM perfil WHERE nombre_perfil = ANY($1::text[])`,
      [[...PERFILES]],
    );
    perfilPorNombre = new Map(perfiles.rows.map((fila) => [fila.nombre_perfil, fila.id]));

    // Fixture de geografía + personas (nombres/cédulas/emails únicos).
    const sufijo = randomUUID().slice(0, 8);
    const estado = await db.query<{ id: number }>(
      `INSERT INTO entidad_federal (nombre) VALUES ($1) RETURNING id`,
      [`Estado Flota IT ${sufijo}`],
    );
    estadoId = estado.rows[0]!.id;
    const ciudad = await db.query<{ id: number }>(
      `INSERT INTO ciudad (entidad_federal_id, nombre) VALUES ($1, $2) RETURNING id`,
      [estadoId, `Ciudad Flota IT ${sufijo}`],
    );
    ciudadId = ciudad.rows[0]!.id;

    const users = new Map<string, AuthDoubleUser>();
    for (let i = 0; i < 5; i += 1) {
      const nombres = `Nombre${i} ${sufijo}`;
      const apellidos = `Apellido${i}`;
      const email = `flota-${sufijo}-${i}@example.com`;
      const persona = await db.query<{ id: string }>(
        `INSERT INTO persona (cedula, nombres, apellidos, email, telefono, ciudad_id)
         VALUES ($1, $2, $3, $4, $5, $6)
         RETURNING id`,
        [`IT-${sufijo}-${i}`, nombres, apellidos, email, `555-${i}`, ciudadId],
      );
      const personaId = persona.rows[0]!.id;
      const userId = randomUUID();
      const fullName = `${nombres} ${apellidos}`;
      users.set(userId, { email, personaId, fullName, active: true });
      personas.push({ personaId, userId, email, fullName });
    }

    // Permisos: LIST_DRIVERS para 4 perfiles; las 6 admin para 2.
    const permisos = new Set<string>();
    for (const perfil of PERFILES_LISTAN) {
      permisos.add(
        permissionKey('Fleet', 'Conductor', 'listarConductores', perfilPorNombre.get(perfil)!),
      );
    }
    for (const perfil of PERFILES_ADMIN) {
      for (const metodo of METODOS_CONDUCTOR_ADMIN) {
        permisos.add(permissionKey('Fleet', 'Conductor', metodo, perfilPorNombre.get(perfil)!));
      }
      for (const metodo of METODOS_VEHICULO_ADMIN) {
        permisos.add(permissionKey('Fleet', 'Vehiculo', metodo, perfilPorNombre.get(perfil)!));
      }
    }

    authDouble = await startAuthDouble({ users });
    cacheDouble = await startCacheDouble({
      actions: new Map([
        ['LIST_DRIVERS', { subsistema: 'Fleet', clase: 'Conductor', metodo: 'listarConductores' }],
        ['CREATE_DRIVER', { subsistema: 'Fleet', clase: 'Conductor', metodo: 'crearConductor' }],
        ['EDIT_DRIVER', { subsistema: 'Fleet', clase: 'Conductor', metodo: 'editarConductor' }],
        [
          'SET_DRIVER_ACTIVE',
          { subsistema: 'Fleet', clase: 'Conductor', metodo: 'cambiarEstadoConductor' },
        ],
        ['CREATE_VEHICLE', { subsistema: 'Fleet', clase: 'Vehiculo', metodo: 'crearVehiculo' }],
        ['EDIT_VEHICLE', { subsistema: 'Fleet', clase: 'Vehiculo', metodo: 'editarVehiculo' }],
        [
          'SET_VEHICLE_ACTIVE',
          { subsistema: 'Fleet', clase: 'Vehiculo', metodo: 'cambiarEstadoVehiculo' },
        ],
      ]),
      permissions: permisos,
    });

    auth = createAuthClient({ address: authDouble.address, timeoutMs: 2_000 });
    cache = createCacheClient({ address: cacheDouble.address, timeoutMs: 2_000 });
    jwtVerifier = createJwtVerifier({
      auth,
      alg: config.JWT_ALG,
      issuer: config.JWT_ISSUER,
      audience: config.JWT_AUDIENCE,
    });
    await jwtVerifier.load();

    app = buildApp({ config, db, logger: logger(), cache, auth, jwtVerifier });
    app.security.refreshBo();

    // Fixtures de listado: tres conductores con distinta disponibilidad/estado/tipo.
    conductorDisponible = await crearConductor(personas[0]!, `LIC-${sufijo}-0`);
    conductorNoDisponible = await crearConductor(personas[1]!, `LIC-${sufijo}-1`);
    conductorInactivo = await crearConductor(personas[2]!, `LIC-${sufijo}-2`);

    vehiculoDisponible = await crearVehiculo(conductorDisponible.id, { vehicleType: 'CAR' });
    vehiculoNoDisponible = await crearVehiculo(conductorNoDisponible.id, {
      vehicleType: 'MOTORCYCLE',
    });
    await editarConductor(conductorNoDisponible.id, { isAvailable: false });
    await cambiarEstadoConductor(conductorInactivo.id, false);
  });

  afterAll(async () => {
    await app.close();
    cache.close();
    auth.close();
    await cacheDouble.stop();
    await authDouble.stop();
    // Limpieza del fixture: vehiculo → conductor → persona → ciudad → estado.
    const ids = personas.map((persona) => persona.personaId);
    await db.query(
      `DELETE FROM vehiculo
       WHERE conductor_id IN (SELECT id FROM conductor WHERE persona_id = ANY($1::uuid[]))`,
      [ids],
    );
    await db.query('DELETE FROM conductor WHERE persona_id = ANY($1::uuid[])', [ids]);
    await db.query('DELETE FROM persona WHERE id = ANY($1::uuid[])', [ids]);
    await db.query('DELETE FROM ciudad WHERE id = $1', [ciudadId]);
    await db.query('DELETE FROM entidad_federal WHERE id = $1', [estadoId]);
    await db.close();
  });

  const token = (perfil: string) =>
    authDouble.signAccess({
      sub: ADMIN_USER_ID,
      email: ADMIN_EMAIL,
      perfiles: [perfilPorNombre.get(perfil)!],
    });

  const ejecutar = (accessToken: string, action: string, params: Record<string, unknown> = {}) =>
    app.inject({
      method: 'POST',
      url: '/execute',
      headers: { authorization: `Bearer ${accessToken}` },
      payload: { action, params },
    });

  const admin = () => token('Superusuario');

  async function crearConductor(persona: PersonaFixture, license: string): Promise<DriverItem> {
    const response = await ejecutar(await admin(), 'CREATE_DRIVER', {
      userId: persona.userId,
      license,
    });
    expect(response.statusCode, response.body).toBe(200);
    return response.json().data as DriverItem;
  }

  const datosVehiculo = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
    brand: 'Toyota',
    model: 'Corolla',
    year: 2020,
    plate: nuevaPlaca(),
    color: 'Rojo',
    vehicleType: 'CAR',
    ...over,
  });

  async function crearVehiculo(
    driverId: string,
    over: Record<string, unknown> = {},
  ): Promise<VehicleItem> {
    const response = await ejecutar(await admin(), 'CREATE_VEHICLE', {
      driverId,
      ...datosVehiculo(over),
    });
    expect(response.statusCode, response.body).toBe(200);
    return response.json().data as VehicleItem;
  }

  async function editarConductor(
    driverId: string,
    params: Record<string, unknown>,
  ): Promise<DriverItem> {
    const response = await ejecutar(await admin(), 'EDIT_DRIVER', { driverId, ...params });
    expect(response.statusCode, response.body).toBe(200);
    return response.json().data as DriverItem;
  }

  async function cambiarEstadoConductor(driverId: string, isActive: boolean): Promise<DriverItem> {
    const response = await ejecutar(await admin(), 'SET_DRIVER_ACTIVE', { driverId, isActive });
    expect(response.statusCode, response.body).toBe(200);
    return response.json().data as DriverItem;
  }

  const contarConductores = async (opts: {
    activo?: boolean;
    disponible?: boolean;
    tipo?: string;
  }): Promise<number> => {
    const result = await db.query<{ n: number }>(
      `SELECT count(*)::int AS n
       FROM conductor c
       LEFT JOIN vehiculo v ON v.conductor_id = c.id
       WHERE ($1::boolean IS NULL OR c.activo = $1)
         AND ($2::boolean IS NULL OR c.disponible = $2)
         AND ($3::tipo_vehiculo_enum IS NULL OR v.tipo_vehiculo = $3)`,
      [opts.activo ?? null, opts.disponible ?? null, opts.tipo ?? null],
    );
    return result.rows[0]!.n;
  };

  it('AC-001: LIST_DRIVERS resuelve la identidad por gRPC y arma el vehículo', async () => {
    const response = await ejecutar(await admin(), 'LIST_DRIVERS', { pageSize: 100 });
    expect(response.statusCode, response.body).toBe(200);
    const data = response.json().data as {
      items: DriverItem[];
      page: number;
      pageSize: number;
      total: number;
    };
    expect(data.page).toBe(1);
    expect(data.pageSize).toBe(100);

    const item = data.items.find((fila) => fila.id === conductorDisponible.id);
    expect(item).toMatchObject({
      id: conductorDisponible.id,
      personaId: personas[0]!.personaId,
      userId: personas[0]!.userId,
      email: personas[0]!.email,
      fullName: personas[0]!.fullName,
      license: conductorDisponible.license,
      isActive: true,
      isAvailable: true,
    });
    expect(item?.vehicle).toMatchObject({
      id: vehiculoDisponible.id,
      driverId: conductorDisponible.id,
      plate: vehiculoDisponible.plate,
      vehicleType: 'CAR',
      isActive: true,
    });
  });

  it('AC-002: filtra por isActive/isAvailable/vehicleType y el total coincide', async () => {
    const inactivos = await ejecutar(await admin(), 'LIST_DRIVERS', {
      isActive: false,
      pageSize: 100,
    });
    const dataInactivos = inactivos.json().data as { items: DriverItem[]; total: number };
    expect(dataInactivos.total).toBe(await contarConductores({ activo: false }));
    expect(dataInactivos.items.map((fila) => fila.id)).toContain(conductorInactivo.id);
    expect(dataInactivos.items.map((fila) => fila.id)).not.toContain(conductorDisponible.id);

    const noDisponibles = await ejecutar(await admin(), 'LIST_DRIVERS', {
      isAvailable: false,
      pageSize: 100,
    });
    const dataNoDisponibles = noDisponibles.json().data as { items: DriverItem[]; total: number };
    expect(dataNoDisponibles.total).toBe(await contarConductores({ disponible: false }));
    expect(dataNoDisponibles.items.map((fila) => fila.id)).toContain(conductorNoDisponible.id);

    const motos = await ejecutar(await admin(), 'LIST_DRIVERS', {
      vehicleType: 'MOTORCYCLE',
      pageSize: 100,
    });
    const dataMotos = motos.json().data as { items: DriverItem[]; total: number };
    expect(dataMotos.total).toBe(await contarConductores({ tipo: 'MOTO' }));
    expect(dataMotos.items.map((fila) => fila.id)).toContain(conductorNoDisponible.id);
    expect(dataMotos.items.map((fila) => fila.id)).not.toContain(conductorDisponible.id);
  });

  it('AC-003: pagina con page/pageSize y rechaza pageSize por encima del máximo', async () => {
    const total = await contarConductores({});
    const pagina1 = await ejecutar(await admin(), 'LIST_DRIVERS', { page: 1, pageSize: 2 });
    const data1 = pagina1.json().data as {
      items: DriverItem[];
      page: number;
      pageSize: number;
      total: number;
    };
    expect(data1.page).toBe(1);
    expect(data1.pageSize).toBe(2);
    expect(data1.total).toBe(total);
    expect(data1.items).toHaveLength(Math.min(2, total));

    const pagina2 = await ejecutar(await admin(), 'LIST_DRIVERS', { page: 2, pageSize: 2 });
    const data2 = pagina2.json().data as { items: DriverItem[]; page: number };
    expect(data2.page).toBe(2);
    expect(data2.items).toHaveLength(Math.min(2, Math.max(total - 2, 0)));
    const ids1 = data1.items.map((fila) => fila.id);
    const ids2 = data2.items.map((fila) => fila.id);
    expect(ids1.some((id) => ids2.includes(id))).toBe(false);

    const excesivo = await ejecutar(await admin(), 'LIST_DRIVERS', { pageSize: 101 });
    expect(excesivo.statusCode).toBe(400);
    expect(excesivo.json().code).toBe('VALIDATION_ERROR');
  });

  it('AC-004: CREATE_DRIVER crea un conductor activo y disponible', async () => {
    const response = await ejecutar(await admin(), 'CREATE_DRIVER', {
      userId: personas[3]!.userId,
      license: `LIC-${randomUUID().slice(0, 8)}`,
    });
    expect(response.statusCode, response.body).toBe(200);
    const data = response.json().data as DriverItem;
    expect(data).toMatchObject({
      personaId: personas[3]!.personaId,
      userId: personas[3]!.userId,
      email: personas[3]!.email,
      fullName: personas[3]!.fullName,
      isActive: true,
      isAvailable: true,
      vehicle: null,
    });

    const fila = await db.query<{ activo: boolean; disponible: boolean }>(
      'SELECT activo, disponible FROM conductor WHERE id = $1',
      [data.id],
    );
    expect(fila.rows[0]).toEqual({ activo: true, disponible: true });
  });

  it('AC-005: userId inexistente → 404 NOT_FOUND y no inserta', async () => {
    const antes = await contarConductores({});
    const response = await ejecutar(await admin(), 'CREATE_DRIVER', {
      userId: randomUUID(),
      license: `LIC-${randomUUID().slice(0, 8)}`,
    });
    expect(response.statusCode).toBe(404);
    expect(response.json().code).toBe('NOT_FOUND');
    expect(await contarConductores({})).toBe(antes);
  });

  it('AC-006: un usuario que ya es conductor → 409 CONFLICT y no inserta', async () => {
    const antes = await contarConductores({});
    const response = await ejecutar(await admin(), 'CREATE_DRIVER', {
      userId: personas[3]!.userId,
      license: `LIC-${randomUUID().slice(0, 8)}`,
    });
    expect(response.statusCode).toBe(409);
    expect(response.json().code).toBe('CONFLICT');
    expect(await contarConductores({})).toBe(antes);
  });

  it('AC-007: una license ya usada → 409 CONFLICT y no cambia nada', async () => {
    const otraPersona = personas[4]!;
    const response = await ejecutar(await admin(), 'CREATE_DRIVER', {
      userId: otraPersona.userId,
      license: conductorDisponible.license,
    });
    expect(response.statusCode).toBe(409);
    expect(response.json().code).toBe('CONFLICT');

    const edicion = await ejecutar(await admin(), 'EDIT_DRIVER', {
      driverId: conductorNoDisponible.id,
      license: conductorDisponible.license,
    });
    expect(edicion.statusCode).toBe(409);
    expect(edicion.json().code).toBe('CONFLICT');
  });

  it('AC-008: EDIT_DRIVER cambia los campos y avanza updatedAt; inexistente → 404', async () => {
    const antes = await db.query<{ updated_at: Date }>(
      'SELECT updated_at FROM conductor WHERE id = $1',
      [conductorDisponible.id],
    );
    await sleep(10);

    const editado = await editarConductor(conductorDisponible.id, {
      license: `LIC-EDIT-${randomUUID().slice(0, 6)}`,
      isAvailable: false,
    });
    expect(editado.license).toMatch(/^LIC-EDIT-/);
    expect(editado.isAvailable).toBe(false);

    const despues = await db.query<{ updated_at: Date }>(
      'SELECT updated_at FROM conductor WHERE id = $1',
      [conductorDisponible.id],
    );
    expect(despues.rows[0]!.updated_at.getTime()).toBeGreaterThan(
      antes.rows[0]!.updated_at.getTime(),
    );

    const inexistente = await ejecutar(await admin(), 'EDIT_DRIVER', {
      driverId: randomUUID(),
      license: 'LIC-X',
    });
    expect(inexistente.statusCode).toBe(404);
    expect(inexistente.json().code).toBe('NOT_FOUND');
  });

  it('AC-009: SET_DRIVER_ACTIVE cambia la bandera sin borrar; repetir no reescribe', async () => {
    const antes = await db.query<{ updated_at: Date }>(
      'SELECT updated_at FROM conductor WHERE id = $1',
      [conductorNoDisponible.id],
    );
    await sleep(10);

    const baja = await cambiarEstadoConductor(conductorNoDisponible.id, false);
    expect(baja.isActive).toBe(false);

    const fila = await db.query<{ activo: boolean }>('SELECT activo FROM conductor WHERE id = $1', [
      conductorNoDisponible.id,
    ]);
    expect(fila.rowCount).toBe(1);
    expect(fila.rows[0]!.activo).toBe(false);
    const trasBaja = await db.query<{ updated_at: Date }>(
      'SELECT updated_at FROM conductor WHERE id = $1',
      [conductorNoDisponible.id],
    );
    expect(trasBaja.rows[0]!.updated_at.getTime()).toBeGreaterThan(
      antes.rows[0]!.updated_at.getTime(),
    );

    await sleep(10);
    await cambiarEstadoConductor(conductorNoDisponible.id, false);
    const trasRepetir = await db.query<{ updated_at: Date }>(
      'SELECT updated_at FROM conductor WHERE id = $1',
      [conductorNoDisponible.id],
    );
    expect(trasRepetir.rows[0]!.updated_at.getTime()).toBe(trasBaja.rows[0]!.updated_at.getTime());

    const inexistente = await ejecutar(await admin(), 'SET_DRIVER_ACTIVE', {
      driverId: randomUUID(),
      isActive: true,
    });
    expect(inexistente.statusCode).toBe(404);
    expect(inexistente.json().code).toBe('NOT_FOUND');
  });

  it('AC-010: CREATE_VEHICLE crea el vehículo activo con plate en mayúsculas; inexistente → 404', async () => {
    const plate = nuevaPlaca().toLowerCase();
    const response = await ejecutar(await admin(), 'CREATE_VEHICLE', {
      driverId: conductorInactivo.id,
      ...datosVehiculo({ plate }),
    });
    expect(response.statusCode, response.body).toBe(200);
    const data = response.json().data as VehicleItem;
    expect(data).toMatchObject({
      driverId: conductorInactivo.id,
      isActive: true,
      vehicleType: 'CAR',
    });
    expect(data.plate).toBe(plate.toUpperCase());

    const fila = await db.query<{ placa: string; activo: boolean }>(
      'SELECT placa, activo FROM vehiculo WHERE id = $1',
      [data.id],
    );
    expect(fila.rows[0]).toEqual({ placa: plate.toUpperCase(), activo: true });

    const inexistente = await ejecutar(await admin(), 'CREATE_VEHICLE', {
      driverId: randomUUID(),
      ...datosVehiculo(),
    });
    expect(inexistente.statusCode).toBe(404);
    expect(inexistente.json().code).toBe('NOT_FOUND');
  });

  it('AC-011: un conductor que ya tiene vehículo → 409 CONFLICT (1:1) y no inserta', async () => {
    const antes = await db.query<{ n: number }>('SELECT count(*)::int AS n FROM vehiculo');
    const response = await ejecutar(await admin(), 'CREATE_VEHICLE', {
      driverId: conductorDisponible.id,
      ...datosVehiculo(),
    });
    expect(response.statusCode).toBe(409);
    expect(response.json().code).toBe('CONFLICT');
    const despues = await db.query<{ n: number }>('SELECT count(*)::int AS n FROM vehiculo');
    expect(despues.rows[0]!.n).toBe(antes.rows[0]!.n);
  });

  it('AC-012: una plate ya usada → 409 CONFLICT en CREATE y EDIT', async () => {
    const conductorLibre = await crearConductor(personas[4]!, `LIC-${randomUUID().slice(0, 8)}`);
    const plateExistente = vehiculoDisponible.plate;
    const crear = await ejecutar(await admin(), 'CREATE_VEHICLE', {
      driverId: conductorLibre.id,
      ...datosVehiculo({ plate: plateExistente }),
    });
    expect(crear.statusCode).toBe(409);
    expect(crear.json().code).toBe('CONFLICT');

    const editar = await ejecutar(await admin(), 'EDIT_VEHICLE', {
      vehicleId: vehiculoNoDisponible.id,
      plate: plateExistente,
    });
    expect(editar.statusCode).toBe(409);
    expect(editar.json().code).toBe('CONFLICT');
  });

  it('AC-013: EDIT_VEHICLE cambia los campos y avanza updatedAt; inexistente → 404', async () => {
    const antes = await db.query<{ updated_at: Date }>(
      'SELECT updated_at FROM vehiculo WHERE id = $1',
      [vehiculoDisponible.id],
    );
    await sleep(10);

    const response = await ejecutar(await admin(), 'EDIT_VEHICLE', {
      vehicleId: vehiculoDisponible.id,
      color: 'Azul',
      year: 2022,
    });
    expect(response.statusCode, response.body).toBe(200);
    const data = response.json().data as VehicleItem;
    expect(data.color).toBe('Azul');
    expect(data.year).toBe(2022);

    const despues = await db.query<{ updated_at: Date }>(
      'SELECT updated_at FROM vehiculo WHERE id = $1',
      [vehiculoDisponible.id],
    );
    expect(despues.rows[0]!.updated_at.getTime()).toBeGreaterThan(
      antes.rows[0]!.updated_at.getTime(),
    );

    const inexistente = await ejecutar(await admin(), 'EDIT_VEHICLE', {
      vehicleId: randomUUID(),
      color: 'Azul',
    });
    expect(inexistente.statusCode).toBe(404);
    expect(inexistente.json().code).toBe('NOT_FOUND');
  });

  it('AC-014: SET_VEHICLE_ACTIVE cambia la bandera sin borrar; repetir no reescribe', async () => {
    const vehicleId = vehiculoDisponible.id;
    const antes = await db.query<{ updated_at: Date }>(
      'SELECT updated_at FROM vehiculo WHERE id = $1',
      [vehicleId],
    );
    await sleep(10);

    const baja = await ejecutar(await admin(), 'SET_VEHICLE_ACTIVE', {
      vehicleId,
      isActive: false,
    });
    expect(baja.statusCode, baja.body).toBe(200);
    expect((baja.json().data as VehicleItem).isActive).toBe(false);

    const fila = await db.query<{ activo: boolean }>('SELECT activo FROM vehiculo WHERE id = $1', [
      vehicleId,
    ]);
    expect(fila.rowCount).toBe(1);
    expect(fila.rows[0]!.activo).toBe(false);
    const trasBaja = await db.query<{ updated_at: Date }>(
      'SELECT updated_at FROM vehiculo WHERE id = $1',
      [vehicleId],
    );
    expect(trasBaja.rows[0]!.updated_at.getTime()).toBeGreaterThan(
      antes.rows[0]!.updated_at.getTime(),
    );

    await sleep(10);
    await ejecutar(await admin(), 'SET_VEHICLE_ACTIVE', { vehicleId, isActive: false });
    const trasRepetir = await db.query<{ updated_at: Date }>(
      'SELECT updated_at FROM vehiculo WHERE id = $1',
      [vehicleId],
    );
    expect(trasRepetir.rows[0]!.updated_at.getTime()).toBe(trasBaja.rows[0]!.updated_at.getTime());

    const inexistente = await ejecutar(await admin(), 'SET_VEHICLE_ACTIVE', {
      vehicleId: randomUUID(),
      isActive: true,
    });
    expect(inexistente.statusCode).toBe(404);
    expect(inexistente.json().code).toBe('NOT_FOUND');
  });

  it('AC-015: un perfil sin permiso recibe 403 y el BO no se ejecuta', async () => {
    let ejecuciones = 0;
    const original = app.security.executeMethod;
    app.security.executeMethod = async (...args) => {
      ejecuciones += 1;
      return original(...args);
    };
    try {
      const pasajero = await token('Pasajero');
      const casos = [
        { action: 'LIST_DRIVERS', params: {} },
        { action: 'CREATE_DRIVER', params: { userId: randomUUID(), license: 'LIC-X' } },
        { action: 'EDIT_DRIVER', params: { driverId: randomUUID(), license: 'LIC-X' } },
        { action: 'SET_DRIVER_ACTIVE', params: { driverId: randomUUID(), isActive: false } },
        { action: 'CREATE_VEHICLE', params: { driverId: randomUUID(), ...datosVehiculo() } },
        { action: 'EDIT_VEHICLE', params: { vehicleId: randomUUID(), color: 'Azul' } },
        { action: 'SET_VEHICLE_ACTIVE', params: { vehicleId: randomUUID(), isActive: false } },
      ];
      for (const caso of casos) {
        const response = await ejecutar(pasajero, caso.action, caso.params);
        expect(response.statusCode, response.body).toBe(403);
        expect(response.json().code).toBe('FORBIDDEN');
      }
    } finally {
      app.security.executeMethod = original;
    }
    expect(ejecuciones).toBe(0);
  });

  it('AC-016: params que no cumplen el esquema Zod → 400 VALIDATION_ERROR', async () => {
    const accessToken = await admin();
    const casos = [
      { action: 'LIST_DRIVERS', params: { pageSize: 101 } },
      { action: 'LIST_DRIVERS', params: { vehicleType: 'TRUCK' } },
      { action: 'CREATE_DRIVER', params: { userId: 'no-uuid', license: 'LIC-X' } },
      {
        action: 'CREATE_VEHICLE',
        params: { driverId: randomUUID(), ...datosVehiculo({ year: 1979 }) },
      },
      {
        action: 'CREATE_VEHICLE',
        params: { driverId: randomUUID(), ...datosVehiculo({ plate: '' }) },
      },
      { action: 'EDIT_VEHICLE', params: { vehicleId: randomUUID(), vehicleType: 'TRUCK' } },
      { action: 'SET_VEHICLE_ACTIVE', params: { vehicleId: randomUUID(), isActive: 'no' } },
    ];
    for (const caso of casos) {
      const response = await ejecutar(accessToken, caso.action, caso.params);
      expect(response.statusCode, `${caso.action} ${JSON.stringify(caso.params)}`).toBe(400);
      expect(response.json().code).toBe('VALIDATION_ERROR');
    }
  });
});

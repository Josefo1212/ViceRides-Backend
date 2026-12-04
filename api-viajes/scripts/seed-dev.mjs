#!/usr/bin/env node
// Seed de datos de desarrollo para `api-viajes`.
//
// Deja la BD lista para probar viajes:
//   - zonas demo activas en ciudades de Zulia;
//   - conductores demo (persona + usuario + perfil Conductor) con vehículo 1:1.
//
// Idempotente y reejecutable. No borra datos transaccionales. SQL parametrizado.
// Usa la cadena DIRECTA de Neon (sin "-pooler").
//
// Uso: pnpm run db:seed
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { config as loadDotenv } from 'dotenv';
import pg from 'pg';

const serviceRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
loadDotenv({ path: join(serviceRoot, '.env'), quiet: true });

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl || !databaseUrl.startsWith('postgres')) {
  console.error('DATABASE_URL ausente o inválida (debe empezar por "postgres").');
  process.exit(1);
}

const directUrl = databaseUrl.replace('-pooler', '');
const PASSWORD = 'Password123';
// Hash argon2id precalculado para "Password123" con params por defecto (dev seed).
const passwordHash = '$argon2id$v=19$m=19456,t=2,p=1$jpzFMZPdWNm0Coa9+vxt7w$lRXbWYdjzkirC31rUFcSCcC/Ejl8CfIq9cTkzM2b1jo';

const ZONES_BY_CITY = {
  Maracaibo: [
    { name: 'Bella Vista', lat: 10.6778, lng: -71.6125 },
    { name: 'La Lago', lat: 10.6717, lng: -71.6069 },
    { name: 'Cecilio Acosta', lat: 10.6383, lng: -71.6358 },
    { name: 'Sambil', lat: 10.6758, lng: -71.6208 },
    { name: 'Centro', lat: 10.6427, lng: -71.6125 },
    { name: 'La Chinita', lat: 10.6667, lng: -71.6050 },
  ],
  'San Francisco': [
    { name: 'San Francisco Centro', lat: 10.5594, lng: -71.6389 },
    { name: 'La Polar', lat: 10.5678, lng: -71.6272 },
    { name: 'Sierra Maestra', lat: 10.5833, lng: -71.6500 },
    { name: 'Los Cortijos', lat: 10.5500, lng: -71.6167 },
  ],
  Cabimas: [
    { name: 'Cabimas Centro', lat: 10.4019, lng: -71.4461 },
    { name: 'La Rosa', lat: 10.4167, lng: -71.4333 },
    { name: 'Ambrosio', lat: 10.3833, lng: -71.4500 },
    { name: 'Punta Icotea', lat: 10.3667, lng: -71.4667 },
  ],
  'Ciudad Ojeda': [
    { name: 'Ciudad Ojeda Centro', lat: 10.2019, lng: -71.3111 },
    { name: 'Las Morochas', lat: 10.2167, lng: -71.3333 },
    { name: 'Tamare', lat: 10.1833, lng: -71.3000 },
  ],
};

const DRIVERS = [
  {
    cedula: 'V-20000001',
    nombres: 'Carlos',
    apellidos: 'Conductor',
    email: 'conductor1@vicerides.local',
    telefono: '+584120000101',
    username: 'conductor1',
    city: 'Maracaibo',
    licencia: 'LIC-ZU-0001',
    vehiculo: { marca: 'Toyota', modelo: 'Corolla', anio: 2022, placa: 'ZUA-101A', color: 'Blanco', tipo: 'CARRO' },
  },
  {
    cedula: 'V-20000002',
    nombres: 'Maria',
    apellidos: 'Reparto',
    email: 'conductor2@vicerides.local',
    telefono: '+584120000102',
    username: 'conductor2',
    city: 'Maracaibo',
    licencia: 'LIC-ZU-0002',
    vehiculo: { marca: 'Bera', modelo: 'SBR', anio: 2023, placa: 'ZUM-202B', color: 'Rojo', tipo: 'MOTO' },
  },
  {
    cedula: 'V-20000003',
    nombres: 'Jose',
    apellidos: 'Ejecutivo',
    email: 'conductor3@vicerides.local',
    telefono: '+584120000103',
    username: 'conductor3',
    city: 'San Francisco',
    licencia: 'LIC-ZU-0003',
    vehiculo: { marca: 'Chevrolet', modelo: 'Silverado', anio: 2021, placa: 'ZUC-303C', color: 'Negro', tipo: 'CAMIONETA' },
  },
];

const client = new pg.Client({ connectionString: directUrl });
await client.connect();

let exitCode = 0;
try {
  await client.query('BEGIN');

  const zulia = await client.query(
    `SELECT id FROM entidad_federal WHERE nombre = 'Zulia' LIMIT 1`,
  );
  if (zulia.rowCount === 0) throw new Error('Falta entidad_federal Zulia. Ejecuta migraciones/seed de auth-service.');

  let zonesCreated = 0;
  for (const [city, zones] of Object.entries(ZONES_BY_CITY)) {
    const ciudad = await client.query(
      `SELECT c.id
       FROM ciudad c
       JOIN entidad_federal ef ON ef.id = c.entidad_federal_id
       WHERE ef.nombre = 'Zulia' AND c.nombre = $1
       LIMIT 1`,
      [city],
    );
    if (ciudad.rowCount === 0) {
      console.warn(`Ciudad omitida (no existe): ${city}`);
      continue;
    }
    const cityId = ciudad.rows[0].id;
    for (const zone of zones) {
      const inserted = await client.query(
        `INSERT INTO zona (ciudad_id, nombre, lat, lng, activo)
         VALUES ($1, $2, $3, $4, true)
         ON CONFLICT (ciudad_id, nombre) DO UPDATE SET
           lat = COALESCE(EXCLUDED.lat, zona.lat),
           lng = COALESCE(EXCLUDED.lng, zona.lng),
           activo = true, updated_at = now()
         RETURNING (xmax = 0) AS inserted`,
        [cityId, zone.name, zone.lat, zone.lng],
      );
      if (inserted.rows[0]?.inserted) zonesCreated += 1;
    }
  }

  await client.query(
    `INSERT INTO perfil (nombre_perfil, descripcion)
     VALUES ('Conductor', 'Usuario que presta el servicio de viaje')
     ON CONFLICT (nombre_perfil) DO NOTHING`,
  );

  let driversCreated = 0;
  let vehiclesCreated = 0;
  for (const d of DRIVERS) {
    const city = await client.query(
      `SELECT c.id
       FROM ciudad c
       JOIN entidad_federal ef ON ef.id = c.entidad_federal_id
       WHERE ef.nombre = 'Zulia' AND c.nombre = $1
       LIMIT 1`,
      [d.city],
    );
    if (city.rowCount === 0) throw new Error(`Ciudad no encontrada para conductor: ${d.city}`);
    const cityId = city.rows[0].id;

    const persona = await client.query(
      `INSERT INTO persona (cedula, nombres, apellidos, email, telefono, ciudad_id)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (email) DO UPDATE SET
         cedula = EXCLUDED.cedula, nombres = EXCLUDED.nombres, apellidos = EXCLUDED.apellidos,
         telefono = EXCLUDED.telefono, ciudad_id = EXCLUDED.ciudad_id, updated_at = now()
       RETURNING id`,
      [d.cedula, d.nombres, d.apellidos, d.email, d.telefono, cityId],
    );
    const personaId = persona.rows[0].id;

    const usuario = await client.query(
      `INSERT INTO usuario (persona_id, username, password_hash)
       VALUES ($1, $2, $3)
       ON CONFLICT (username) DO UPDATE SET
         persona_id = EXCLUDED.persona_id, password_hash = EXCLUDED.password_hash,
         activo = true, intentos_fallidos = 0, bloqueado_hasta = NULL, updated_at = now()
       RETURNING id`,
      [personaId, d.username, passwordHash],
    );
    const usuarioId = usuario.rows[0].id;

    await client.query(
      `INSERT INTO usuario_perfil (usuario_id, perfil_id)
       SELECT $1, p.id FROM perfil p WHERE p.nombre_perfil = 'Conductor'
       ON CONFLICT (usuario_id, perfil_id) DO NOTHING`,
      [usuarioId],
    );

    const conductor = await client.query(
      `INSERT INTO conductor (persona_id, licencia, disponible, activo)
       VALUES ($1, $2, true, true)
       ON CONFLICT (persona_id) DO UPDATE SET
         licencia = EXCLUDED.licencia, disponible = true, activo = true, updated_at = now()
       RETURNING id, (xmax = 0) AS inserted`,
      [personaId, d.licencia],
    );
    if (conductor.rows[0]?.inserted) driversCreated += 1;
    const conductorId = conductor.rows[0].id;

    const vehiculo = await client.query(
      `INSERT INTO vehiculo (conductor_id, marca, modelo, anio, placa, color, tipo_vehiculo, activo)
       VALUES ($1, $2, $3, $4, $5, $6, $7, true)
       ON CONFLICT (conductor_id) DO UPDATE SET
         marca = EXCLUDED.marca, modelo = EXCLUDED.modelo, anio = EXCLUDED.anio,
         placa = EXCLUDED.placa, color = EXCLUDED.color, tipo_vehiculo = EXCLUDED.tipo_vehiculo,
         activo = true, updated_at = now()
       RETURNING id, (xmax = 0) AS inserted`,
      [conductorId, d.vehiculo.marca, d.vehiculo.modelo, d.vehiculo.anio, d.vehiculo.placa, d.vehiculo.color, d.vehiculo.tipo],
    );
    if (vehiculo.rows[0]?.inserted) vehiclesCreated += 1;
  }

  await client.query('COMMIT');
  console.log(`Seed api-viajes listo. Zonas nuevas: ${zonesCreated}. Conductores nuevos: ${driversCreated}. Vehículos nuevos: ${vehiclesCreated}. Password conductores: ${PASSWORD}`);
} catch (error) {
  await client.query('ROLLBACK').catch(() => {});
  console.error(error instanceof Error ? error.message : error);
  exitCode = 1;
} finally {
  await client.end();
}

process.exit(exitCode);

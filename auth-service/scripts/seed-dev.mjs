#!/usr/bin/env node
// Seed de datos de desarrollo para `auth-service`.
//
// Deja la BD de desarrollo lista para probar la aplicación:
//   - una ciudad base (`Distrito Capital` / `Caracas`);
//   - el usuario `admin_prueba` (password `Password123`) con **todos** los
//     perfiles asignados.
//
// Es infraestructura de desarrollo (como `db-migrate.mjs` y
// `rbac-bootstrap.mjs`): no vive en el motor de reflexión ni en `queries.yaml`.
// SQL parametrizado (Art. 2.5). Usa la cadena DIRECTA de Neon (sin "-pooler").
//
// Idempotente y reejecutable: cada corrida vuelve a dejar la contraseña en
// `Password123`, reactiva al usuario y asegura todos los perfiles.
//
// Los perfiles y métodos del catálogo RBAC los siembran las migraciones; el
// comando `pnpm run db:seed` corre `db:migrate` antes que este script.
//
// Uso: pnpm run db:seed
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { argon2id, hash as argon2Hash } from 'argon2';
import { config as loadDotenv } from 'dotenv';
import pg from 'pg';

const serviceRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
loadDotenv({ path: join(serviceRoot, '.env'), quiet: true });

const USERNAME = 'admin_prueba';
const PASSWORD = 'Password123';
const EMAIL = 'admin_prueba@example.com';
const CEDULA = 'V-00000001';
const NOMBRES = 'Admin';
const APELLIDOS = 'Prueba';
const TELEFONO = '+584120000000';
const ENTIDAD_FEDERAL = 'Distrito Capital';
const CIUDAD = 'Caracas';

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl || !databaseUrl.startsWith('postgres')) {
  console.error('DATABASE_URL ausente o inválida (debe empezar por "postgres").');
  process.exit(1);
}

// Neon: la cadena directa quita el sufijo "-pooler" del host.
const directUrl = databaseUrl.replace('-pooler', '');

// Mismos parámetros de argon2id que el servicio (defaults de `config/env.ts`).
const passwordHash = await argon2Hash(PASSWORD, {
  type: argon2id,
  memoryCost: Number(process.env.ARGON2_MEMORY_KIB ?? 19_456),
  timeCost: Number(process.env.ARGON2_TIME_COST ?? 2),
  parallelism: Number(process.env.ARGON2_PARALLELISM ?? 1),
});

const client = new pg.Client({ connectionString: directUrl });
await client.connect();

let exitCode = 0;
try {
  await client.query('BEGIN');

  const catalogo = await client.query('SELECT count(*)::int AS n FROM perfil');
  if (catalogo.rows[0].n === 0) {
    throw new Error('El catálogo RBAC está vacío. Ejecuta `pnpm run db:migrate` primero.');
  }

  // 1. Geografía base.
  await client.query(
    `INSERT INTO entidad_federal (nombre) VALUES ($1)
     ON CONFLICT (nombre) DO NOTHING`,
    [ENTIDAD_FEDERAL],
  );
  await client.query(
    `INSERT INTO ciudad (entidad_federal_id, nombre)
     SELECT id, $2 FROM entidad_federal WHERE nombre = $1
     ON CONFLICT (entidad_federal_id, nombre) DO NOTHING`,
    [ENTIDAD_FEDERAL, CIUDAD],
  );
  await client.query(
    `INSERT INTO entidad_federal (nombre) VALUES ($1)
     ON CONFLICT (nombre) DO NOTHING`,
    ['Zulia'],
  );
  await client.query(
    `INSERT INTO ciudad (entidad_federal_id, nombre)
     SELECT ef.id, c.nombre
     FROM entidad_federal ef
     CROSS JOIN (VALUES
       ('El Toro'), ('San Timoteo'), ('Cabimas'), ('Encontrados'), ('San Carlos del Zulia'),
       ('Pueblo Nuevo-El Chivo'), ('La Concepción'), ('Casigua-El Cubo'), ('Concepción'),
       ('Ciudad Ojeda'), ('Machiques'), ('San Rafael de El Moján'), ('Maracaibo'),
       ('Los Puertos de Altagracia'), ('Sinamaica'), ('Villa del Rosario'), ('San Francisco'),
       ('Santa Rita'), ('Tía Juana'), ('Bobures'), ('Bachaquero')
     ) AS c(nombre)
     WHERE ef.nombre = $1
     ON CONFLICT (entidad_federal_id, nombre) DO NOTHING`,
    ['Zulia'],
  );
  const ciudad = await client.query(
    `SELECT c.id FROM ciudad c
     JOIN entidad_federal e ON e.id = c.entidad_federal_id
     WHERE e.nombre = $1 AND c.nombre = $2`,
    [ENTIDAD_FEDERAL, CIUDAD],
  );

  // 2. Persona del administrador (idempotente por email).
  const persona = await client.query(
    `INSERT INTO persona (cedula, nombres, apellidos, email, telefono, ciudad_id)
     VALUES ($1, $2, $3, $4, $5, $6)
     ON CONFLICT (email) DO UPDATE SET
       cedula = EXCLUDED.cedula,
       nombres = EXCLUDED.nombres,
       apellidos = EXCLUDED.apellidos,
       telefono = EXCLUDED.telefono,
       ciudad_id = EXCLUDED.ciudad_id,
       updated_at = now()
     RETURNING id`,
    [CEDULA, NOMBRES, APELLIDOS, EMAIL, TELEFONO, ciudad.rows[0].id],
  );

  // 3. Usuario: contraseña `Password123`, activo y sin bloqueo (idempotente).
  const usuario = await client.query(
    `INSERT INTO usuario (persona_id, username, password_hash)
     VALUES ($1, $2, $3)
     ON CONFLICT (username) DO UPDATE SET
       persona_id = EXCLUDED.persona_id,
       password_hash = EXCLUDED.password_hash,
       activo = true,
       debe_cambiar_clave = false,
       intentos_fallidos = 0,
       bloqueado_hasta = NULL,
       updated_at = now()
     RETURNING id`,
    [persona.rows[0].id, USERNAME, passwordHash],
  );

  // 4. Todos los perfiles del catálogo (independientes y acumulables).
  const asignados = await client.query(
    `INSERT INTO usuario_perfil (usuario_id, perfil_id)
     SELECT $1, id FROM perfil
     ON CONFLICT (usuario_id, perfil_id) DO NOTHING
     RETURNING perfil_id`,
    [usuario.rows[0].id],
  );

  const total = await client.query(
    `SELECT count(*)::int AS n FROM usuario_perfil WHERE usuario_id = $1`,
    [usuario.rows[0].id],
  );

  await client.query('COMMIT');
  console.log(
    `Seed listo: ${USERNAME} (${EMAIL}) con ${total.rows[0].n} perfiles ` +
      `(${asignados.rowCount} nuevos). Contraseña: ${PASSWORD}.`,
  );
} catch (error) {
  await client.query('ROLLBACK').catch(() => {});
  console.error(error instanceof Error ? error.message : error);
  exitCode = 1;
} finally {
  await client.end();
}

process.exit(exitCode);

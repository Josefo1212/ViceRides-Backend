#!/usr/bin/env node
// Bootstrap del primer Superusuario (spec 006, FR-019).
//
// Asigna el perfil Superusuario a un usuario **existente** por email, de forma
// idempotente, para no crear el primer administrador a mano. Es infraestructura
// (como db-migrate.mjs): no vive en el motor de reflexión ni en queries.yaml.
// SQL parametrizado (Art. 2.5). Usa la cadena DIRECTA de Neon (sin "-pooler").
//
// Uso: pnpm run rbac:bootstrap -- <email>
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { config as loadDotenv } from 'dotenv';
import pg from 'pg';

const serviceRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
loadDotenv({ path: join(serviceRoot, '.env'), quiet: true });

const email = process.argv[2];
if (!email || !email.includes('@')) {
  console.error('Uso: pnpm run rbac:bootstrap -- <email>');
  process.exit(1);
}

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl || !databaseUrl.startsWith('postgres')) {
  console.error('DATABASE_URL ausente o inválida (debe empezar por "postgres").');
  process.exit(1);
}

// Neon: la cadena directa quita el sufijo "-pooler" del host.
const directUrl = databaseUrl.replace('-pooler', '');

const client = new pg.Client({ connectionString: directUrl });
await client.connect();

let exitCode = 0;
try {
  await client.query('BEGIN');

  const usuario = await client.query(
    `SELECT u.id
     FROM usuario u
     JOIN persona pe ON pe.id = u.persona_id
     WHERE lower(pe.email) = lower($1)`,
    [email],
  );
  if (usuario.rowCount === 0) {
    throw new Error(`No existe un usuario con el email "${email}".`);
  }

  const perfil = await client.query("SELECT id FROM perfil WHERE nombre_perfil = 'Superusuario'");
  if (perfil.rowCount === 0) {
    throw new Error('No existe el perfil "Superusuario" (aplica las migraciones primero).');
  }

  const insert = await client.query(
    `INSERT INTO usuario_perfil (usuario_id, perfil_id)
     VALUES ($1, $2)
     ON CONFLICT (usuario_id, perfil_id) DO NOTHING
     RETURNING perfil_id`,
    [usuario.rows[0].id, perfil.rows[0].id],
  );

  await client.query('COMMIT');
  console.log(
    insert.rowCount === 1
      ? `Perfil Superusuario asignado a ${email}.`
      : `${email} ya tenía el perfil Superusuario (sin cambios).`,
  );
} catch (error) {
  await client.query('ROLLBACK').catch(() => {});
  console.error(error instanceof Error ? error.message : error);
  exitCode = 1;
} finally {
  await client.end();
}

process.exit(exitCode);

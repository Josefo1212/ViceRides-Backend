#!/usr/bin/env node
// Runner de migraciones en SQL plano numerado (db/migrations/NNN_nombre.sql).
//
// - Aplica solo las migraciones pendientes, cada una en su transacción.
// - El control de lo aplicado es un ARCHIVO LOCAL (no una tabla en la BD):
//   db/migrations/.migraciones-aplicadas (una línea por archivo, en orden).
// - Usa la cadena DIRECTA de Neon (sin "-pooler"); la app usa la pooled.
//
// Copia de auth-service (las utilidades se duplican por servicio, Art. 1.5).
// Uso: pnpm run db:migrate
import { appendFileSync, existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { config as loadDotenv } from 'dotenv';
import pg from 'pg';

const serviceRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
// Permite apuntar a otro directorio en pruebas (MIGRATIONS_DIR / MIGRATION_CONTROL_FILE).
const migrationsDir = process.env.MIGRATIONS_DIR
  ? resolve(process.env.MIGRATIONS_DIR)
  : join(serviceRoot, 'db', 'migrations');
const controlFile = process.env.MIGRATION_CONTROL_FILE
  ? resolve(process.env.MIGRATION_CONTROL_FILE)
  : join(migrationsDir, '.migraciones-aplicadas');

loadDotenv({ path: join(serviceRoot, '.env'), quiet: true });

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl || !databaseUrl.startsWith('postgres')) {
  console.error('DATABASE_URL ausente o inválida (debe empezar por "postgres").');
  process.exit(1);
}

// Neon: la cadena directa quita el sufijo "-pooler" del host.
const directUrl = databaseUrl.replace('-pooler', '');

const readApplied = () =>
  existsSync(controlFile)
    ? new Set(
        readFileSync(controlFile, 'utf8')
          .split('\n')
          .map((line) => line.trim())
          .filter(Boolean),
      )
    : new Set();

const applied = readApplied();
const allFiles = readdirSync(migrationsDir)
  .filter((name) => /^\d{3}_.+\.sql$/.test(name))
  .sort();
const pending = allFiles.filter((name) => !applied.has(name));

if (pending.length === 0) {
  console.log(`Sin migraciones pendientes (${allFiles.length} aplicadas).`);
  process.exit(0);
}

const client = new pg.Client({ connectionString: directUrl });
await client.connect();
let failed = false;

try {
  for (const name of pending) {
    const sql = readFileSync(join(migrationsDir, name), 'utf8');
    process.stdout.write(`Aplicando ${name} ... `);
    try {
      await client.query('BEGIN');
      await client.query(sql);
      await client.query('COMMIT');
      appendFileSync(controlFile, `${name}\n`);
      console.log('OK');
    } catch (error) {
      await client.query('ROLLBACK');
      console.log('ERROR');
      console.error(error instanceof Error ? error.message : error);
      failed = true;
      break;
    }
  }
} finally {
  await client.end();
}

process.exit(failed ? 1 : 0);

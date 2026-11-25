import { execFile } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { verify as argon2Verify } from 'argon2';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadConfig } from '../../src/config/env.js';
import { Database } from '../../src/database/Database.js';

const run = promisify(execFile);
const SERVICE_ROOT = fileURLToPath(new URL('../..', import.meta.url));
const SCRIPT = join(SERVICE_ROOT, 'scripts', 'seed-dev.mjs');

const MIGRATION_001 = fileURLToPath(
  new URL('../../db/migrations/001_security_actions.sql', import.meta.url),
);
const MIGRATION_002 = fileURLToPath(
  new URL('../../db/migrations/002_rbac_admin.sql', import.meta.url),
);
const MIGRATION_003 = fileURLToPath(
  new URL('../../db/migrations/003_session_subsystem.sql', import.meta.url),
);

/**
 * `scripts/seed-dev.mjs`: deja `admin_prueba` (password `Password123`) con
 * todos los perfiles, de forma idempotente. Integración contra la BD de
 * desarrollo (Neon, ADR-0001). El usuario **no** se borra: es el dato de
 * prueba que el seed debe dejar disponible.
 */
describe('seed de desarrollo (integración)', () => {
  let db: Database;

  const ejecutarSeed = () => run('node', [SCRIPT], { cwd: SERVICE_ROOT });

  beforeAll(async () => {
    db = new Database(loadConfig());
    await db.query(readFileSync(MIGRATION_001, 'utf8'));
    await db.query(readFileSync(MIGRATION_002, 'utf8'));
    await db.query(readFileSync(MIGRATION_003, 'utf8'));
  });

  afterAll(async () => {
    await db.close();
  });

  it('AC-001: crea admin_prueba activo, con todos los perfiles y Password123', async () => {
    const { stdout } = await ejecutarSeed();
    expect(stdout).toContain('Seed listo');

    const usuario = await db.query<{ id: string; password_hash: string; activo: boolean }>(
      `SELECT u.id, u.password_hash, u.activo
       FROM usuario u
       JOIN persona p ON p.id = u.persona_id
       WHERE lower(u.username) = 'admin_prueba' AND lower(p.email) = 'admin_prueba@example.com'`,
    );
    expect(usuario.rowCount).toBe(1);
    expect(usuario.rows[0]!.activo).toBe(true);
    expect(await argon2Verify(usuario.rows[0]!.password_hash, 'Password123')).toBe(true);

    const perfiles = await db.query<{ nombre_perfil: string }>(
      `SELECT p.nombre_perfil
       FROM usuario_perfil up
       JOIN perfil p ON p.id = up.perfil_id
       WHERE up.usuario_id = $1
       ORDER BY p.nombre_perfil`,
      [usuario.rows[0]!.id],
    );
    const total = await db.query<{ n: number }>('SELECT count(*)::int AS n FROM perfil');
    expect(perfiles.rowCount).toBe(total.rows[0]!.n);
    expect(perfiles.rows.map((f) => f.nombre_perfil)).toContain('Superusuario');
  });

  it('AC-001: reejecutar el seed no duplica ni pierde perfiles (idempotente)', async () => {
    const snapshot = async () => {
      const usuario = await db.query<{ id: string }>(
        `SELECT u.id FROM usuario u
         JOIN persona p ON p.id = u.persona_id
         WHERE lower(u.username) = 'admin_prueba'`,
      );
      const perfiles = await db.query<{ n: number }>(
        'SELECT count(*)::int AS n FROM usuario_perfil WHERE usuario_id = $1',
        [usuario.rows[0]!.id],
      );
      return { usuarioId: usuario.rows[0]!.id, perfiles: perfiles.rows[0]!.n };
    };

    const antes = await snapshot();
    await ejecutarSeed();
    const despues = await snapshot();
    expect(despues).toEqual(antes);
  });
});

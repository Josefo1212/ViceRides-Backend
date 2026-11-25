import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadConfig } from '../../src/config/env.js';
import { Database } from '../../src/database/Database.js';
import { provisionFixtures, type AuthFixtures } from './support/auth-fixtures.js';

const run = promisify(execFile);
const SERVICE_ROOT = fileURLToPath(new URL('../..', import.meta.url));
const SCRIPT = join(SERVICE_ROOT, 'scripts', 'rbac-bootstrap.mjs');
const MIGRATION_002 = fileURLToPath(
  new URL('../../db/migrations/002_rbac_admin.sql', import.meta.url),
);

/**
 * AC-018: `rbac:bootstrap` asigna el perfil `Superusuario` a un usuario
 * existente por email, de forma idempotente, y falla si el email no existe.
 * Integración contra la BD de desarrollo (Neon, ADR-0001).
 */
describe('bootstrap del primer Superusuario (integración)', () => {
  let db: Database;
  let fixtures: AuthFixtures;
  let email: string;
  const emails: string[] = [];

  const crearUsuario = async (correo: string): Promise<void> => {
    const sufijo = randomUUID().slice(0, 8);
    const persona = await db.query<{ id: string }>(
      `INSERT INTO persona (cedula, nombres, apellidos, email, telefono, ciudad_id)
       VALUES ($1, 'Boot', 'Strap', $2, '+584121234567', $3)
       RETURNING id`,
      [`B${sufijo}`, correo, fixtures.ciudadId],
    );
    await db.query(
      `INSERT INTO usuario (persona_id, username, password_hash)
       VALUES ($1, $2, 'no-usada-en-la-prueba')`,
      [persona.rows[0]!.id, `boot${sufijo}`],
    );
  };

  const contarSuperusuario = async (correo: string): Promise<number> => {
    const result = await db.query<{ n: number }>(
      `SELECT count(*)::int AS n
       FROM usuario_perfil up
       JOIN usuario u ON u.id = up.usuario_id
       JOIN persona pe ON pe.id = u.persona_id
       JOIN perfil p ON p.id = up.perfil_id
       WHERE lower(pe.email) = lower($1) AND p.nombre_perfil = 'Superusuario'`,
      [correo],
    );
    return result.rows[0]!.n;
  };

  beforeAll(async () => {
    db = new Database(loadConfig());
    // Asegura el perfil Superusuario (la migración es idempotente).
    await db.query(readFileSync(MIGRATION_002, 'utf8'));
    fixtures = await provisionFixtures(db);
    email = `bootstrap-${randomUUID()}@example.com`;
    emails.push(email);
    await crearUsuario(email);
  });

  afterAll(async () => {
    await fixtures.cleanup(emails);
    await db.close();
  });

  it('AC-018: asigna el perfil Superusuario por email', async () => {
    expect(await contarSuperusuario(email)).toBe(0);

    const { stdout } = await run('node', [SCRIPT, email]);
    expect(stdout).toContain('Superusuario asignado');
    expect(await contarSuperusuario(email)).toBe(1);
  });

  it('AC-018: es idempotente (no duplica la asignación)', async () => {
    const { stdout } = await run('node', [SCRIPT, email]);
    expect(stdout).toContain('ya tenía el perfil Superusuario');
    expect(await contarSuperusuario(email)).toBe(1);
  });

  it('AC-018: falla con un email inexistente', async () => {
    await expect(run('node', [SCRIPT, 'no-existe@example.com'])).rejects.toMatchObject({
      code: 1,
    });
  });
});

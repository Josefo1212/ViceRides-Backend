import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadConfig } from '../../src/config/env.js';
import { Database } from '../../src/database/Database.js';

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
 * Refactor de BO (Security/Session): la migración `003_session_subsystem.sql`
 * siembra el subsistema `Session` en el catálogo (solo DML, idempotente) para
 * que el catálogo de la BD refleje `src/bo/` (Art. 5.2). Se ejecuta contra la
 * BD de desarrollo (Neon, ADR-0001).
 */
describe('migración 003_session_subsystem (integración)', () => {
  let db: Database;

  const aplicar = async (): Promise<void> => {
    await db.query(readFileSync(MIGRATION_001, 'utf8'));
    await db.query(readFileSync(MIGRATION_002, 'utf8'));
    await db.query(readFileSync(MIGRATION_003, 'utf8'));
  };

  beforeAll(async () => {
    db = new Database(loadConfig());
    await aplicar();
  });

  afterAll(async () => {
    await db.close();
  });

  it('AC-001: la migración 003 es solo DML (sin DDL)', () => {
    const sql = readFileSync(MIGRATION_003, 'utf8');
    expect(/^\d{3}_.+\.sql$/.test(MIGRATION_003.split('/').pop() ?? '')).toBe(true);
    expect(sql).not.toMatch(/\b(ALTER|DROP|TRUNCATE|CREATE)\b/i);
  });

  it('AC-001: siembra el subsistema Session sin acciones', async () => {
    const subsistema = await db.query<{ id: number; nombre: string; activo: boolean }>(
      'SELECT id, nombre, activo FROM subsistema WHERE nombre = $1',
      ['Session'],
    );
    expect(subsistema.rowCount).toBe(1);
    expect(subsistema.rows[0]).toMatchObject({ nombre: 'Session', activo: true });

    const acciones = await db.query<{ n: number }>(
      `SELECT count(*)::int AS n
       FROM metodo m
       JOIN clase c ON c.id = m.clase_id
       JOIN subsistema s ON s.id = c.subsistema_id
       WHERE s.nombre = 'Session'`,
    );
    expect(acciones.rows[0]!.n).toBe(0);
  });

  it('AC-001: reejecutar la migración no duplica el subsistema (idempotente)', async () => {
    const antes = await db.query<{ n: number }>(
      "SELECT count(*)::int AS n FROM subsistema WHERE nombre = 'Session'",
    );
    await aplicar();
    const despues = await db.query<{ n: number }>(
      "SELECT count(*)::int AS n FROM subsistema WHERE nombre = 'Session'",
    );
    expect(despues.rows[0]!.n).toBe(antes.rows[0]!.n);
    expect(despues.rows[0]!.n).toBe(1);
  });
});

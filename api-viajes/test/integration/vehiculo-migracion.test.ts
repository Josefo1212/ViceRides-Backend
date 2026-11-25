import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadConfig } from '../../src/config/env.js';
import { Database } from '../../src/database/Database.js';

const MIGRATION = fileURLToPath(
  new URL('../../db/migrations/002_vehiculo_activo.sql', import.meta.url),
);

interface ColumnaRow {
  column_name: string;
  column_default: string | null;
  is_nullable: string;
}

/**
 * AC-017: la migración `002_vehiculo_activo.sql` añade a `vehiculo` la bandera de
 * baja lógica (Art. 2.4). Es DDL, solo hacia adelante e idempotente. Se ejecuta
 * contra la BD de desarrollo (Neon, ADR-0001).
 */
describe('migración 002_vehiculo_activo (integración)', () => {
  let db: Database;

  const aplicar = async (): Promise<void> => {
    await db.query(readFileSync(MIGRATION, 'utf8'));
  };

  beforeAll(async () => {
    db = new Database(loadConfig());
    await aplicar();
  });

  afterAll(async () => {
    await db.close();
  });

  it('AC-017: es solo DDL aditivo sobre vehiculo (sin DROP)', () => {
    const sql = readFileSync(MIGRATION, 'utf8');
    expect(sql).toMatch(/ALTER TABLE vehiculo/i);
    expect(sql).toMatch(/ADD COLUMN IF NOT EXISTS/i);
    expect(sql).not.toMatch(/DROP\s+(TABLE|COLUMN)/i);
    expect(sql).not.toMatch(/CREATE TABLE|ALTER TABLE (conductor|zona)/i);
  });

  it('AC-017: vehiculo tiene activo (NOT NULL con default)', async () => {
    const result = await db.query<ColumnaRow>(
      `SELECT column_name, column_default, is_nullable
       FROM information_schema.columns
       WHERE table_name = 'vehiculo' AND column_name = 'activo'`,
    );

    expect(result.rows).toHaveLength(1);
    const fila = result.rows[0]!;
    expect(fila.is_nullable, 'activo debe ser NOT NULL').toBe('NO');
    expect(fila.column_default, 'activo debe tener default').toMatch(/true/i);
  });

  it('AC-017: reejecutarla no falla (idempotente)', async () => {
    await expect(aplicar()).resolves.toBeUndefined();
  });
});

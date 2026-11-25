import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadConfig } from '../../src/config/env.js';
import { Database } from '../../src/database/Database.js';

const MIGRATION = fileURLToPath(
  new URL('../../db/migrations/001_zona_campos.sql', import.meta.url),
);

interface ColumnaRow {
  column_name: string;
  column_default: string | null;
  is_nullable: string;
}

/**
 * AC-012: la migración `001_zona_campos.sql` añade a `zona` las columnas de baja
 * lógica y marca de agua (Art. 2.4, 8.1). Es DDL, solo hacia adelante e
 * idempotente. Se ejecuta contra la BD de desarrollo (Neon, ADR-0001).
 */
describe('migración 001_zona_campos (integración)', () => {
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

  it('AC-012: es solo DDL aditivo sobre zona (sin DROP)', () => {
    const sql = readFileSync(MIGRATION, 'utf8');
    expect(sql).toMatch(/ALTER TABLE zona/i);
    expect(sql).toMatch(/ADD COLUMN IF NOT EXISTS/i);
    expect(sql).not.toMatch(/DROP\s+(TABLE|COLUMN)/i);
    expect(sql).not.toMatch(/CREATE TABLE|ALTER TABLE (ciudad|entidad_federal)/i);
  });

  it('AC-012: zona tiene activo, created_at y updated_at (NOT NULL con default)', async () => {
    const result = await db.query<ColumnaRow>(
      `SELECT column_name, column_default, is_nullable
       FROM information_schema.columns
       WHERE table_name = 'zona' AND column_name = ANY($1::text[])`,
      [['activo', 'created_at', 'updated_at']],
    );

    expect(result.rows.map((r) => r.column_name).sort()).toEqual([
      'activo',
      'created_at',
      'updated_at',
    ]);
    for (const fila of result.rows) {
      expect(fila.is_nullable, `${fila.column_name} debe ser NOT NULL`).toBe('NO');
      expect(fila.column_default, `${fila.column_name} debe tener default`).not.toBeNull();
    }
  });

  it('AC-012: reejecutarla no falla (idempotente)', async () => {
    await expect(aplicar()).resolves.toBeUndefined();
  });
});

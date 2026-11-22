import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadConfig } from '../../src/config/env.js';
import { Database } from '../../src/database/Database.js';

const MIGRATION = fileURLToPath(
  new URL('../../db/migrations/003_pago_idempotency.sql', import.meta.url),
);

interface ColumnaRow {
  column_name: string;
  data_type: string;
  character_maximum_length: number | null;
  is_nullable: string;
}

interface IndiceRow {
  indexname: string;
  indexdef: string;
}

/**
 * AC-021: la migración 003_pago_idempotency.sql añade a pago_viaje la columna
 * de idempotencia y su índice único parcial (Art. 4.2, 9.5 aprobado). Es DDL,
 * solo hacia adelante e idempotente. Se ejecuta contra la BD de desarrollo
 * (Neon, ADR-0001).
 */
describe('migración 003_pago_idempotency (integración)', () => {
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

  it('AC-021: es solo DDL aditivo sobre pago_viaje (sin DROP)', () => {
    const sql = readFileSync(MIGRATION, 'utf8');
    expect(sql).toMatch(/ALTER TABLE (public\.)?pago_viaje/i);
    expect(sql).toMatch(/ADD COLUMN IF NOT EXISTS idempotency_key varchar\(64\)/i);
    expect(sql).toMatch(/CREATE UNIQUE INDEX IF NOT EXISTS uq_pago_idempotency/i);
    expect(sql).not.toMatch(/DROP\s+(TABLE|COLUMN|INDEX)/i);
    expect(sql).not.toMatch(/CREATE TABLE|ALTER TABLE (viaje|usuario|persona|zona)/i);
  });

  it('AC-021: pago_viaje tiene idempotency_key varchar(64) nullable', async () => {
    const result = await db.query<ColumnaRow>(
      "SELECT column_name, data_type, character_maximum_length, is_nullable FROM information_schema.columns WHERE table_name = 'pago_viaje' AND column_name = 'idempotency_key'",
    );

    expect(result.rows).toHaveLength(1);
    const fila = result.rows[0]!;
    expect(fila.column_name).toBe('idempotency_key');
    expect(fila.data_type).toBe('character varying');
    expect(fila.character_maximum_length).toBe(64);
    expect(fila.is_nullable).toBe('YES');
  });

  it('AC-021: el índice uq_pago_idempotency es único y parcial', async () => {
    const result = await db.query<IndiceRow>(
      "SELECT indexname, indexdef FROM pg_indexes WHERE schemaname = 'public' AND tablename = 'pago_viaje' AND indexname = 'uq_pago_idempotency'",
    );

    expect(result.rows).toHaveLength(1);
    const fila = result.rows[0]!;
    expect(fila.indexdef).toMatch(/CREATE UNIQUE INDEX/i);
    expect(fila.indexdef).toMatch(/\(idempotency_key\)/i);
    expect(fila.indexdef).toMatch(/WHERE .*idempotency_key IS NOT NULL/i);
  });

  it('AC-021: las filas históricas siguen legibles (columna nullable)', async () => {
    const result = await db.query<{ total: number }>(
      'SELECT count(*)::int AS total FROM pago_viaje WHERE idempotency_key IS NULL',
    );
    expect(result.rows[0]!.total).toBeGreaterThanOrEqual(0);
  });

  it('AC-021: reejecutarla no falla (idempotente)', async () => {
    await expect(aplicar()).resolves.toBeUndefined();
  });
});

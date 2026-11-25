import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadConfig } from '../../src/config/env.js';
import { Database } from '../../src/database/Database.js';

const MIGRATION = fileURLToPath(
  new URL('../../db/migrations/004_pago_idempotency_retry.sql', import.meta.url),
);

interface IndiceRow {
  indexname: string;
  indexdef: string;
}

/**
 * AC-013: la migración `004_pago_idempotency_retry.sql` corrige el índice de
 * `003` para excluir los pagos `RECHAZADO`, de modo que un reintento con la
 * misma `Idempotency-Key` inserte una fila nueva sin borrar historial
 * (Q3 aprobado 2026-11-22). DDL forward-only reentrante, contra Neon de
 * desarrollo (ADR-0001).
 */
describe('migración 004_pago_idempotency_retry (integración)', () => {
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

  it('AC-013: solo recrea el índice de idempotencia (sin tocar datos ni tablas)', () => {
    const sql = readFileSync(MIGRATION, 'utf8');
    expect(sql).toMatch(/DROP INDEX IF EXISTS uq_pago_idempotency/i);
    expect(sql).toMatch(/CREATE UNIQUE INDEX IF NOT EXISTS uq_pago_idempotency/i);
    expect(sql).toMatch(/estado_pago <> 'RECHAZADO'/i);
    expect(sql).not.toMatch(/DROP\s+(TABLE|COLUMN)|DELETE\s+FROM|ALTER TABLE/i);
  });

  it('AC-013: el índice activo excluye RECHAZADO y sigue excluyendo NULL', async () => {
    const result = await db.query<IndiceRow>(
      "SELECT indexname, indexdef FROM pg_indexes WHERE schemaname = 'public' AND tablename = 'pago_viaje' AND indexname = 'uq_pago_idempotency'",
    );

    expect(result.rows).toHaveLength(1);
    const fila = result.rows[0]!;
    expect(fila.indexdef).toMatch(/CREATE UNIQUE INDEX/i);
    expect(fila.indexdef).toMatch(/\(idempotency_key\)/i);
    expect(fila.indexdef).toMatch(/idempotency_key IS NOT NULL/i);
    expect(fila.indexdef).toMatch(/RECHAZADO/i);
  });

  it('AC-013: las filas históricas siguen legibles', async () => {
    const result = await db.query<{ total: number }>(
      'SELECT count(*)::int AS total FROM pago_viaje',
    );
    expect(result.rows[0]!.total).toBeGreaterThanOrEqual(0);
  });

  it('AC-013: reejecutarla no falla (idempotente)', async () => {
    await expect(aplicar()).resolves.toBeUndefined();
  });
});

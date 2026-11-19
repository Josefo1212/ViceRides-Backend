import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadConfig } from '../../src/config/env.js';
import { Database } from '../../src/database/Database.js';

const MIGRATION_006 = fileURLToPath(
  new URL('../../db/migrations/006_trips_actions.sql', import.meta.url),
);

const PERFILES = [
  'Pasajero',
  'ClienteDelivery',
  'Conductor',
  'Repartidor',
  'Comercio',
  'OperadorFlota',
  'Soporte',
  'Auditor',
  'Superusuario',
] as const;

const count = async (db: Database, sql: string, params: unknown[] = []): Promise<number> => {
  const result = await db.query<{ n: number }>(sql, params);
  return result.rows[0]!.n;
};

/**
 * AC-020: la migración `006_trips_actions.sql` siembra la action
 * `GET_MY_CONTEXT` (subsistema `Trips`) para los 9 perfiles. Solo DML e
 * idempotente. Se ejecuta contra la BD de desarrollo (Neon, ADR-0001).
 */
describe('migración 006_trips_actions (integración)', () => {
  let db: Database;

  const aplicar = async (): Promise<void> => {
    await db.query(readFileSync(MIGRATION_006, 'utf8'));
  };

  beforeAll(async () => {
    db = new Database(loadConfig());
    await aplicar();
  });

  afterAll(async () => {
    await db.close();
  });

  it('AC-020: la migración es solo DML (sin DDL)', () => {
    const sql = readFileSync(MIGRATION_006, 'utf8');
    expect(/^\d{3}_.+\.sql$/.test(MIGRATION_006.split('/').pop() ?? '')).toBe(true);
    expect(sql).not.toMatch(/\b(ALTER|DROP|TRUNCATE|CREATE)\b/i);
  });

  it('AC-020: crea el subsistema Trips', async () => {
    const n = await count(db, `SELECT count(*)::int AS n FROM subsistema WHERE nombre = 'Trips'`);
    expect(n).toBe(1);
  });

  it('AC-020: crea la clase Contexto bajo Trips', async () => {
    const n = await count(
      db,
      `SELECT count(*)::int AS n
       FROM clase c
       JOIN subsistema s ON s.id = c.subsistema_id
       WHERE s.nombre = 'Trips' AND c.nombre = 'Contexto'`,
    );
    expect(n).toBe(1);
  });

  it('AC-020: crea el método miContexto con la action GET_MY_CONTEXT', async () => {
    const result = await db.query<{ subsistema: string; clase: string; metodo: string }>(
      `SELECT s.nombre AS subsistema, c.nombre AS clase, m.nombre AS metodo
       FROM metodo m
       JOIN clase c ON c.id = m.clase_id
       JOIN subsistema s ON s.id = c.subsistema_id
       WHERE m.action = 'GET_MY_CONTEXT'`,
    );
    expect(result.rows).toEqual([{ subsistema: 'Trips', clase: 'Contexto', metodo: 'miContexto' }]);
  });

  it('AC-020: concede el permiso a los 9 perfiles', async () => {
    const result = await db.query<{ nombre_perfil: string }>(
      `SELECT p.nombre_perfil
       FROM permiso_metodo pm
       JOIN metodo m ON m.id = pm.metodo_id
       JOIN perfil p ON p.id = pm.perfil_id
       WHERE m.action = 'GET_MY_CONTEXT'
       ORDER BY p.nombre_perfil`,
    );
    const nombres = result.rows.map((fila) => fila.nombre_perfil);
    expect(nombres).toEqual([...PERFILES].sort());
  });

  it('AC-020: reejecutar la migración no cambia el catálogo (idempotente)', async () => {
    const snapshot = async () => ({
      subsistemas: await count(db, 'SELECT count(*)::int AS n FROM subsistema'),
      clases: await count(db, 'SELECT count(*)::int AS n FROM clase'),
      metodos: await count(db, 'SELECT count(*)::int AS n FROM metodo'),
      permisos: await count(db, 'SELECT count(*)::int AS n FROM permiso_metodo'),
    });

    const antes = await snapshot();
    await aplicar();
    const despues = await snapshot();
    expect(despues).toEqual(antes);
  });
});

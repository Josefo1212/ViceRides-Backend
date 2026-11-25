import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadConfig } from '../../src/config/env.js';
import { Database } from '../../src/database/Database.js';

const MIGRATION_009 = fileURLToPath(
  new URL('../../db/migrations/009_trip_actions.sql', import.meta.url),
);

const METODOS = [
  { action: 'REQUEST_TRIP', metodo: 'solicitarViaje' },
  { action: 'LIST_MY_TRIPS', metodo: 'listarMisViajes' },
  { action: 'GET_TRIP', metodo: 'obtenerViaje' },
  { action: 'CANCEL_TRIP', metodo: 'cancelarViaje' },
] as const;

const PERFILES = ['Pasajero', 'Superusuario'] as const;

const count = async (db: Database, sql: string, params: unknown[] = []): Promise<number> => {
  const result = await db.query<{ n: number }>(sql, params);
  return result.rows[0]!.n;
};

/**
 * AC-014: la migración `009_trip_actions.sql` siembra la clase `Viaje` en el
 * subsistema `Trips` existente, las 4 actions y sus permisos (solo
 * `Pasajero`/`Superusuario`). Solo DML, idempotente y hacia adelante. Se ejecuta
 * contra la BD de desarrollo (Neon, ADR-0001).
 */
describe('migración 009_trip_actions (integración)', () => {
  let db: Database;

  const aplicar = async (): Promise<void> => {
    await db.query(readFileSync(MIGRATION_009, 'utf8'));
  };

  beforeAll(async () => {
    db = new Database(loadConfig());
    await aplicar();
  });

  afterAll(async () => {
    await db.close();
  });

  it('AC-014: la migración es solo DML (sin DDL)', () => {
    const sql = readFileSync(MIGRATION_009, 'utf8');
    expect(/^\d{3}_.+\.sql$/.test(MIGRATION_009.split('/').pop() ?? '')).toBe(true);
    expect(sql).not.toMatch(/\b(ALTER|DROP|TRUNCATE|CREATE)\b/i);
  });

  it('AC-014: crea la clase Viaje bajo el subsistema Trips', async () => {
    const result = await db.query<{ nombre: string }>(
      `SELECT c.nombre
       FROM clase c
       JOIN subsistema s ON s.id = c.subsistema_id
       WHERE s.nombre = 'Trips' AND c.nombre = 'Viaje'`,
    );
    expect(result.rows.map((fila) => fila.nombre)).toEqual(['Viaje']);
  });

  it('AC-014: crea los 4 métodos con sus actions', async () => {
    const result = await db.query<{ action: string; metodo: string }>(
      `SELECT m.action, m.nombre AS metodo
       FROM metodo m
       JOIN clase c ON c.id = m.clase_id
       JOIN subsistema s ON s.id = c.subsistema_id
       WHERE s.nombre = 'Trips' AND c.nombre = 'Viaje'
         AND m.action = ANY($1::text[])
       ORDER BY m.action`,
      [METODOS.map((entry) => entry.action)],
    );
    expect(result.rows).toEqual([...METODOS].sort((a, b) => a.action.localeCompare(b.action)));
  });

  it('AC-014: las 4 actions quedan solo en Pasajero y Superusuario', async () => {
    const result = await db.query<{ action: string; nombre_perfil: string }>(
      `SELECT m.action, p.nombre_perfil
       FROM permiso_metodo pm
       JOIN metodo m ON m.id = pm.metodo_id
       JOIN perfil p ON p.id = pm.perfil_id
       WHERE m.action = ANY($1::text[])
       ORDER BY m.action, p.nombre_perfil`,
      [METODOS.map((entry) => entry.action)],
    );
    const esperado = [...METODOS]
      .sort((a, b) => a.action.localeCompare(b.action))
      .flatMap(({ action }) =>
        [...PERFILES].sort().map((nombre_perfil) => ({ action, nombre_perfil })),
      );
    expect(result.rows).toEqual(esperado);
  });

  it('AC-014: reejecutar la migración no cambia el catálogo (idempotente)', async () => {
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

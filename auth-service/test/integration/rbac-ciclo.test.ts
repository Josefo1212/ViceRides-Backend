import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadConfig } from '../../src/config/env.js';
import { Database } from '../../src/database/Database.js';

const MIGRACION_010 = fileURLToPath(
  new URL('../../db/migrations/010_cycle_trip_actions.sql', import.meta.url),
);

const METODOS = [
  { action: 'LIST_MY_DRIVER_TRIPS', metodo: 'listarViajesConductor' },
  { action: 'START_TRIP', metodo: 'iniciarViaje' },
  { action: 'END_TRIP', metodo: 'finalizarViaje' },
  { action: 'CANCEL_TRIP_BY_DRIVER', metodo: 'cancelarPorConductor' },
  { action: 'CANCEL_TRIP_BY_SYSTEM', metodo: 'cancelarPorSistema' },
] as const;

const PERFILES: Readonly<Record<string, readonly string[]>> = {
  LIST_MY_DRIVER_TRIPS: ['Conductor', 'Superusuario'],
  START_TRIP: ['Conductor', 'Superusuario'],
  END_TRIP: ['Conductor', 'Superusuario'],
  CANCEL_TRIP_BY_DRIVER: ['Conductor', 'Superusuario'],
  CANCEL_TRIP_BY_SYSTEM: ['Superusuario', 'OperadorFlota', 'Soporte'],
};

const count = async (db: Database, sql: string): Promise<number> => {
  const result = await db.query<{ n: number }>(sql);
  return result.rows[0]!.n;
};

/**
 * FR-015/AC-011: la migración `010` siembra 5 actions bajo la clase `Viaje`
 * ya existente y 11 permisos (4×2 + 3). Solo DML, idempotente y hacia adelante.
 * Se ejecuta contra la BD de desarrollo (Neon, ADR-0001).
 */
describe('migración 010_cycle_trip_actions (integración)', () => {
  let db: Database;

  const aplicar = async (): Promise<void> => {
    await db.query(readFileSync(MIGRACION_010, 'utf8'));
  };

  beforeAll(async () => {
    db = new Database(loadConfig());
    await aplicar();
  });

  afterAll(async () => {
    await db.close();
  });

  it('la migración es solo DML (sin DDL)', () => {
    const sql = readFileSync(MIGRACION_010, 'utf8');
    expect(/^\d{3}_.+\.sql$/.test(MIGRACION_010.split('/').pop() ?? '')).toBe(true);
    expect(sql).not.toMatch(/\b(ALTER|DROP|TRUNCATE|CREATE)\b/i);
  });

  it('crea los 5 métodos con sus actions bajo Trips/Viaje', async () => {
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

  it('siembra exactamente 11 permisos según la matriz aprobada', async () => {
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
        [...(PERFILES[action] ?? [])].sort().map((nombre_perfil) => ({ action, nombre_perfil })),
      );
    expect(esperado).toHaveLength(11);
    expect(result.rows).toEqual(esperado);
  });

  it('010 siembra 5 actions y 11 permisos propios (el total crece con cada spec)', async () => {
    const acciones = METODOS.map(({ action }) => action);
    const metodos = await db.query<{ n: number }>(
      'SELECT count(*)::int AS n FROM metodo WHERE action = ANY($1::text[])',
      [acciones],
    );
    const permisos = await db.query<{ n: number }>(
      `SELECT count(*)::int AS n
       FROM permiso_metodo pm
       JOIN metodo m ON m.id = pm.metodo_id
       WHERE m.action = ANY($1::text[])`,
      [acciones],
    );
    expect(metodos.rows[0]!.n).toBe(5);
    expect(permisos.rows[0]!.n).toBe(11);
  });

  it('reejecutar la migración no cambia el catálogo (idempotente)', async () => {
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

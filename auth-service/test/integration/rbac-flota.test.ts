import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadConfig } from '../../src/config/env.js';
import { Database } from '../../src/database/Database.js';

const MIGRATION_008 = fileURLToPath(
  new URL('../../db/migrations/008_fleet_actions.sql', import.meta.url),
);

const PERFILES_LISTAN = ['Superusuario', 'OperadorFlota', 'Soporte', 'Auditor'] as const;
const PERFILES_ADMIN = ['Superusuario', 'OperadorFlota'] as const;

const ACCIONES_ADMIN = [
  'CREATE_DRIVER',
  'EDIT_DRIVER',
  'SET_DRIVER_ACTIVE',
  'CREATE_VEHICLE',
  'EDIT_VEHICLE',
  'SET_VEHICLE_ACTIVE',
] as const;

const count = async (db: Database, sql: string, params: unknown[] = []): Promise<number> => {
  const result = await db.query<{ n: number }>(sql, params);
  return result.rows[0]!.n;
};

/**
 * AC-018: la migración `008_fleet_actions.sql` siembra el subsistema `Fleet`, sus
 * clases `Conductor`/`Vehiculo`, las 7 acciones y sus permisos (LIST_DRIVERS para
 * 4 perfiles; las 6 de administración solo para Superusuario y OperadorFlota).
 * Solo DML e idempotente. Se ejecuta contra la BD de desarrollo (Neon, ADR-0001).
 */
describe('migración 008_fleet_actions (integración)', () => {
  let db: Database;

  const aplicar = async (): Promise<void> => {
    await db.query(readFileSync(MIGRATION_008, 'utf8'));
  };

  beforeAll(async () => {
    db = new Database(loadConfig());
    await aplicar();
  });

  afterAll(async () => {
    await db.close();
  });

  it('AC-018: la migración es solo DML (sin DDL)', () => {
    const sql = readFileSync(MIGRATION_008, 'utf8');
    expect(/^\d{3}_.+\.sql$/.test(MIGRATION_008.split('/').pop() ?? '')).toBe(true);
    expect(sql).not.toMatch(/\b(ALTER|DROP|TRUNCATE|CREATE)\b/i);
  });

  it('AC-018: crea el subsistema Fleet con las clases Conductor y Vehiculo', async () => {
    const result = await db.query<{ nombre: string }>(
      `SELECT c.nombre
       FROM clase c
       JOIN subsistema s ON s.id = c.subsistema_id
       WHERE s.nombre = 'Fleet' AND c.nombre = ANY($1::text[])
       ORDER BY c.nombre`,
      [['Conductor', 'Vehiculo']],
    );
    expect(result.rows.map((fila) => fila.nombre)).toEqual(['Conductor', 'Vehiculo']);
  });

  it('AC-018: crea los 7 métodos con sus actions', async () => {
    const result = await db.query<{ action: string; metodo: string; clase: string }>(
      `SELECT m.action, m.nombre AS metodo, c.nombre AS clase
       FROM metodo m
       JOIN clase c ON c.id = m.clase_id
       JOIN subsistema s ON s.id = c.subsistema_id
       WHERE s.nombre = 'Fleet'
       ORDER BY m.action`,
    );
    expect(result.rows).toEqual([
      { action: 'CREATE_DRIVER', metodo: 'crearConductor', clase: 'Conductor' },
      { action: 'CREATE_VEHICLE', metodo: 'crearVehiculo', clase: 'Vehiculo' },
      { action: 'EDIT_DRIVER', metodo: 'editarConductor', clase: 'Conductor' },
      { action: 'EDIT_VEHICLE', metodo: 'editarVehiculo', clase: 'Vehiculo' },
      { action: 'LIST_DRIVERS', metodo: 'listarConductores', clase: 'Conductor' },
      { action: 'SET_DRIVER_ACTIVE', metodo: 'cambiarEstadoConductor', clase: 'Conductor' },
      { action: 'SET_VEHICLE_ACTIVE', metodo: 'cambiarEstadoVehiculo', clase: 'Vehiculo' },
    ]);
  });

  it('AC-018: LIST_DRIVERS queda concedida a los 4 perfiles', async () => {
    const result = await db.query<{ nombre_perfil: string }>(
      `SELECT p.nombre_perfil
       FROM permiso_metodo pm
       JOIN metodo m ON m.id = pm.metodo_id
       JOIN perfil p ON p.id = pm.perfil_id
       WHERE m.action = 'LIST_DRIVERS'
       ORDER BY p.nombre_perfil`,
    );
    expect(result.rows.map((fila) => fila.nombre_perfil)).toEqual([...PERFILES_LISTAN].sort());
  });

  it('AC-018: las 6 de administración quedan solo en Superusuario y OperadorFlota', async () => {
    const result = await db.query<{ action: string; nombre_perfil: string }>(
      `SELECT m.action, p.nombre_perfil
       FROM permiso_metodo pm
       JOIN metodo m ON m.id = pm.metodo_id
       JOIN perfil p ON p.id = pm.perfil_id
       WHERE m.action = ANY($1::text[])
       ORDER BY m.action, p.nombre_perfil`,
      [[...ACCIONES_ADMIN]],
    );
    const esperado = [...ACCIONES_ADMIN]
      .sort()
      .flatMap((action) =>
        [...PERFILES_ADMIN].sort().map((nombre_perfil) => ({ action, nombre_perfil })),
      );
    expect(result.rows).toEqual(esperado);
  });

  it('AC-018: reejecutar la migración no cambia el catálogo (idempotente)', async () => {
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

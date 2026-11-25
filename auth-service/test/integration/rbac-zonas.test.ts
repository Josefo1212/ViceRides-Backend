import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadConfig } from '../../src/config/env.js';
import { Database } from '../../src/database/Database.js';

const MIGRATION_007 = fileURLToPath(
  new URL('../../db/migrations/007_zona_actions.sql', import.meta.url),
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

const ACCIONES_ADMIN = ['CREATE_ZONE', 'EDIT_ZONE', 'SET_ZONE_ACTIVE'] as const;

const count = async (db: Database, sql: string, params: unknown[] = []): Promise<number> => {
  const result = await db.query<{ n: number }>(sql, params);
  return result.rows[0]!.n;
};

/**
 * AC-013: la migración `007_zona_actions.sql` siembra la clase `Zona` bajo
 * `Trips`, sus 4 acciones y sus permisos (LIST_ZONES para los 9 perfiles; las 3
 * de administración solo para Superusuario). Solo DML e idempotente. Se ejecuta
 * contra la BD de desarrollo (Neon, ADR-0001).
 */
describe('migración 007_zona_actions (integración)', () => {
  let db: Database;

  const aplicar = async (): Promise<void> => {
    await db.query(readFileSync(MIGRATION_007, 'utf8'));
  };

  beforeAll(async () => {
    db = new Database(loadConfig());
    await aplicar();
  });

  afterAll(async () => {
    await db.close();
  });

  it('AC-013: la migración es solo DML (sin DDL)', () => {
    const sql = readFileSync(MIGRATION_007, 'utf8');
    expect(/^\d{3}_.+\.sql$/.test(MIGRATION_007.split('/').pop() ?? '')).toBe(true);
    expect(sql).not.toMatch(/\b(ALTER|DROP|TRUNCATE|CREATE)\b/i);
  });

  it('AC-013: crea la clase Zona bajo el subsistema Trips', async () => {
    const n = await count(
      db,
      `SELECT count(*)::int AS n
       FROM clase c
       JOIN subsistema s ON s.id = c.subsistema_id
       WHERE s.nombre = 'Trips' AND c.nombre = 'Zona'`,
    );
    expect(n).toBe(1);
  });

  it('AC-013: crea los 4 métodos con sus actions', async () => {
    const result = await db.query<{ action: string; metodo: string }>(
      `SELECT m.action, m.nombre AS metodo
       FROM metodo m
       JOIN clase c ON c.id = m.clase_id
       JOIN subsistema s ON s.id = c.subsistema_id
       WHERE s.nombre = 'Trips' AND c.nombre = 'Zona'
       ORDER BY m.action`,
    );
    expect(result.rows).toEqual([
      { action: 'CREATE_ZONE', metodo: 'crearZona' },
      { action: 'EDIT_ZONE', metodo: 'editarZona' },
      { action: 'LIST_ZONES', metodo: 'listarZonas' },
      { action: 'SET_ZONE_ACTIVE', metodo: 'cambiarEstadoZona' },
    ]);
  });

  it('AC-013: LIST_ZONES queda concedida a los 9 perfiles', async () => {
    const result = await db.query<{ nombre_perfil: string }>(
      `SELECT p.nombre_perfil
       FROM permiso_metodo pm
       JOIN metodo m ON m.id = pm.metodo_id
       JOIN perfil p ON p.id = pm.perfil_id
       WHERE m.action = 'LIST_ZONES'
       ORDER BY p.nombre_perfil`,
    );
    expect(result.rows.map((fila) => fila.nombre_perfil)).toEqual([...PERFILES].sort());
  });

  it('AC-013: las 3 acciones de administración quedan solo en Superusuario', async () => {
    const result = await db.query<{ action: string; nombre_perfil: string }>(
      `SELECT m.action, p.nombre_perfil
       FROM permiso_metodo pm
       JOIN metodo m ON m.id = pm.metodo_id
       JOIN perfil p ON p.id = pm.perfil_id
       WHERE m.action = ANY($1::text[])
       ORDER BY m.action, p.nombre_perfil`,
      [[...ACCIONES_ADMIN]],
    );
    expect(result.rows).toEqual([
      { action: 'CREATE_ZONE', nombre_perfil: 'Superusuario' },
      { action: 'EDIT_ZONE', nombre_perfil: 'Superusuario' },
      { action: 'SET_ZONE_ACTIVE', nombre_perfil: 'Superusuario' },
    ]);
  });

  it('AC-013: reejecutar la migración no cambia el catálogo (idempotente)', async () => {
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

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

/** Permisos base de sesión que recibe **todo** perfil (FR-011, FR-012, HU-005). */
const PERMISOS_BASE = ['GET_MY_PROFILE', 'ACTIVATE_MY_PROFILE', 'DEACTIVATE_MY_PROFILE'] as const;

/** Las 11 acciones de administración (exclusivas de `Superusuario`). */
const ACCIONES_ADMIN = [
  'LIST_SUBSYSTEMS',
  'LIST_ACTIONS',
  'LIST_PROFILES',
  'CREATE_PROFILE',
  'EDIT_PROFILE',
  'SET_PROFILE_ACTIVE',
  'LIST_PERMISSIONS',
  'GRANT_PERMISSION',
  'REVOKE_PERMISSION',
  'SET_USER_PROFILES',
  'LIST_USER_PROFILES',
] as const;

/** Las 13 acciones nuevas de 006 con su ubicación en el catálogo. */
const ACCIONES_006: Record<string, { clase: string; metodo: string }> = {
  LIST_SUBSYSTEMS: { clase: 'Catalogo', metodo: 'listarSubsistemas' },
  LIST_ACTIONS: { clase: 'Catalogo', metodo: 'listarAcciones' },
  LIST_PROFILES: { clase: 'Perfil', metodo: 'listarPerfiles' },
  CREATE_PROFILE: { clase: 'Perfil', metodo: 'crearPerfil' },
  EDIT_PROFILE: { clase: 'Perfil', metodo: 'editarPerfil' },
  SET_PROFILE_ACTIVE: { clase: 'Perfil', metodo: 'cambiarEstadoPerfil' },
  LIST_PERMISSIONS: { clase: 'Perfil', metodo: 'listarPermisos' },
  GRANT_PERMISSION: { clase: 'Perfil', metodo: 'concederPermiso' },
  REVOKE_PERMISSION: { clase: 'Perfil', metodo: 'revocarPermiso' },
  ACTIVATE_MY_PROFILE: { clase: 'Perfil', metodo: 'activarMiPerfil' },
  DEACTIVATE_MY_PROFILE: { clase: 'Perfil', metodo: 'desactivarMiPerfil' },
  SET_USER_PROFILES: { clase: 'Asignacion', metodo: 'establecerPerfilesUsuario' },
  LIST_USER_PROFILES: { clase: 'Asignacion', metodo: 'listarPerfilesDeUsuario' },
};

const count = async (db: Database, sql: string, params: unknown[] = []): Promise<number> => {
  const result = await db.query<{ n: number }>(sql, params);
  return result.rows[0]!.n;
};

/**
 * AC-017: la migración `002_rbac_admin.sql` siembra el RBAC administrativo
 * (solo DML, sin DDL) y es **idempotente**. Se ejecuta contra la BD de
 * desarrollo (Neon, ADR-0001).
 */
describe('migración 002_rbac_admin (integración)', () => {
  let db: Database;

  const aplicar = async (): Promise<void> => {
    await db.query(readFileSync(MIGRATION_001, 'utf8'));
    await db.query(readFileSync(MIGRATION_002, 'utf8'));
  };

  beforeAll(async () => {
    db = new Database(loadConfig());
    await aplicar();
  });

  afterAll(async () => {
    await db.close();
  });

  it('AC-017: la migración 002 es solo DML (sin DDL)', () => {
    const sql = readFileSync(MIGRATION_002, 'utf8');
    expect(/^\d{3}_.+\.sql$/.test(MIGRATION_002.split('/').pop() ?? '')).toBe(true);
    expect(sql).not.toMatch(/\b(ALTER|DROP|TRUNCATE|CREATE)\b/i);
  });

  it('AC-017: deja los 9 perfiles', async () => {
    const result = await db.query<{ nombre_perfil: string }>(
      'SELECT nombre_perfil FROM perfil ORDER BY nombre_perfil',
    );
    const nombres = result.rows.map((fila) => fila.nombre_perfil);
    for (const perfil of PERFILES) {
      expect(nombres).toContain(perfil);
    }
  });

  it('AC-017: crea las clases Catalogo y Asignacion bajo Security', async () => {
    const result = await db.query<{ nombre: string }>(
      `SELECT c.nombre
       FROM clase c
       JOIN subsistema s ON s.id = c.subsistema_id
       WHERE s.nombre = 'Security' AND c.nombre IN ('Catalogo', 'Asignacion')
       ORDER BY c.nombre`,
    );
    expect(result.rows.map((fila) => fila.nombre)).toEqual(['Asignacion', 'Catalogo']);
  });

  it('AC-017: inserta las 13 acciones de 006 con su ubicación', async () => {
    const result = await db.query<{
      action: string;
      subsistema: string;
      clase: string;
      metodo: string;
    }>(
      `SELECT m.action, s.nombre AS subsistema, c.nombre AS clase, m.nombre AS metodo
       FROM metodo m
       JOIN clase c ON c.id = m.clase_id
       JOIN subsistema s ON s.id = c.subsistema_id
       WHERE m.action = ANY($1::text[])`,
      [Object.keys(ACCIONES_006)],
    );
    expect(result.rowCount).toBe(Object.keys(ACCIONES_006).length);
    for (const fila of result.rows) {
      expect(fila.subsistema).toBe('Security');
      expect(ACCIONES_006[fila.action]).toEqual({ clase: fila.clase, metodo: fila.metodo });
    }
  });

  it('AC-017: concede los permisos base a los 9 perfiles', async () => {
    const porAccion = await db.query<{ action: string; n: number }>(
      `SELECT m.action, count(*)::int AS n
       FROM permiso_metodo pm
       JOIN metodo m ON m.id = pm.metodo_id
       JOIN perfil p ON p.id = pm.perfil_id
       WHERE m.action = ANY($1::text[]) AND p.nombre_perfil = ANY($2::text[])
       GROUP BY m.action`,
      [PERMISOS_BASE, PERFILES],
    );
    const mapa = new Map(porAccion.rows.map((fila) => [fila.action, fila.n]));
    for (const action of PERMISOS_BASE) {
      expect(mapa.get(action)).toBe(PERFILES.length);
    }
  });

  it('AC-017: Superusuario recibe todos los métodos de Security', async () => {
    const totales = await count(
      db,
      `SELECT count(*)::int AS n
       FROM metodo m
       JOIN clase c ON c.id = m.clase_id
       JOIN subsistema s ON s.id = c.subsistema_id
       WHERE s.nombre = 'Security'`,
    );
    const deSuperusuario = await count(
      db,
      `SELECT count(*)::int AS n
       FROM permiso_metodo pm
       JOIN perfil p ON p.id = pm.perfil_id
       JOIN metodo m ON m.id = pm.metodo_id
       JOIN clase c ON c.id = m.clase_id
       JOIN subsistema s ON s.id = c.subsistema_id
       WHERE p.nombre_perfil = 'Superusuario' AND s.nombre = 'Security'`,
    );
    expect(deSuperusuario).toBe(totales);
  });

  it('AC-017: ningún otro perfil tiene acciones de administración', async () => {
    const n = await count(
      db,
      `SELECT count(*)::int AS n
       FROM permiso_metodo pm
       JOIN perfil p ON p.id = pm.perfil_id
       JOIN metodo m ON m.id = pm.metodo_id
       WHERE p.nombre_perfil <> 'Superusuario'
         AND m.action = ANY($1::text[])`,
      [ACCIONES_ADMIN],
    );
    expect(n).toBe(0);
  });

  it('AC-017: reejecutar la migración no cambia el catálogo (idempotente)', async () => {
    const snapshot = async () => ({
      perfiles: await count(db, 'SELECT count(*)::int AS n FROM perfil'),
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

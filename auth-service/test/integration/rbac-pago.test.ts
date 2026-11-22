import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadConfig } from '../../src/config/env.js';
import { Database } from '../../src/database/Database.js';

const MIGRATION = fileURLToPath(
  new URL('../../db/migrations/011_payment_actions.sql', import.meta.url),
);

const PASAJERO = ['Pasajero', 'Superusuario'] as const;
const OPERACION = ['OperadorFlota', 'Soporte', 'Superusuario'] as const;

const METODOS = [
  { action: 'CONFIRM_PAYMENT', metodo: 'confirmarPago', perfiles: OPERACION },
  { action: 'CREATE_PAYMENT', metodo: 'crearPago', perfiles: PASAJERO },
  { action: 'GET_PAYMENT', metodo: 'obtenerPago', perfiles: PASAJERO },
  { action: 'LIST_MY_PAYMENTS', metodo: 'listarMisPagos', perfiles: PASAJERO },
  { action: 'REJECT_PAYMENT', metodo: 'rechazarPago', perfiles: OPERACION },
] as const;

const ACTIONS = METODOS.map((entry) => entry.action);

const count = async (db: Database, sql: string): Promise<number> => {
  const result = await db.query<{ n: number }>(sql);
  return result.rows[0]!.n;
};

/**
 * AC-016: la migración `011_payment_actions.sql` siembra la clase `Pago` en el
 * subsistema `Trips`, las 5 actions de pago y sus 12 permisos (2+2+2+3+3).
 * Solo DML, idempotente y hacia adelante, contra Neon de desarrollo
 * (Art. 1.3, 9.5, ADR-0001). El motor de `api-viajes` no escribe aquí.
 */
describe('migración 011_payment_actions (integración)', () => {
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

  it('AC-016: la migración es solo DML', () => {
    const sql = readFileSync(MIGRATION, 'utf8');
    expect(sql).not.toMatch(/\b(ALTER|DROP|TRUNCATE|CREATE)\b/i);
    expect(sql).toMatch(/INSERT INTO metodo/i);
    expect(sql).toMatch(/permiso_metodo/i);
  });

  it('AC-016: crea la clase Pago bajo el subsistema Trips', async () => {
    const result = await db.query<{ nombre: string }>(
      `SELECT c.nombre
       FROM clase c
       JOIN subsistema s ON s.id = c.subsistema_id
       WHERE s.nombre = 'Trips' AND c.nombre = 'Pago'`,
    );
    expect(result.rows.map((fila) => fila.nombre)).toEqual(['Pago']);
  });

  it('AC-016: siembra los 5 métodos con los nombres del BO reflejable', async () => {
    const result = await db.query<{ action: string; metodo: string }>(
      `SELECT m.action, m.nombre AS metodo
       FROM metodo m
       JOIN clase c ON c.id = m.clase_id
       JOIN subsistema s ON s.id = c.subsistema_id
       WHERE s.nombre = 'Trips' AND c.nombre = 'Pago'
         AND m.action = ANY($1::text[])
       ORDER BY m.action`,
      [[...ACTIONS]],
    );
    expect(result.rows).toEqual(
      METODOS.map(({ action, metodo }) => ({ action, metodo })).sort((a, b) =>
        a.action.localeCompare(b.action),
      ),
    );
  });

  it('AC-016: la matriz queda exactamente en 12 permisos (2+2+2+3+3)', async () => {
    const result = await db.query<{ action: string; nombre_perfil: string }>(
      `SELECT m.action, p.nombre_perfil
       FROM permiso_metodo pm
       JOIN metodo m ON m.id = pm.metodo_id
       JOIN perfil p ON p.id = pm.perfil_id
       WHERE m.action = ANY($1::text[])
       ORDER BY m.action, p.nombre_perfil`,
      [[...ACTIONS]],
    );
    const esperado = METODOS.flatMap(({ action, perfiles }) =>
      [...perfiles].sort().map((nombre_perfil) => ({ action, nombre_perfil })),
    ).sort(
      (a, b) => a.action.localeCompare(b.action) || a.nombre_perfil.localeCompare(b.nombre_perfil),
    );
    expect(result.rows).toEqual(esperado);
    expect(result.rows).toHaveLength(12);
  });

  it('AC-016: 011 siembra 5 actions y 12 permisos propios (el total crece con cada spec)', async () => {
    const metodos = await db.query<{ n: number }>(
      'SELECT count(*)::int AS n FROM metodo WHERE action = ANY($1::text[])',
      [[...ACTIONS]],
    );
    const permisos = await db.query<{ n: number }>(
      `SELECT count(*)::int AS n
       FROM permiso_metodo pm
       JOIN metodo m ON m.id = pm.metodo_id
       WHERE m.action = ANY($1::text[])`,
      [[...ACTIONS]],
    );
    expect(metodos.rows[0]!.n).toBe(5);
    expect(permisos.rows[0]!.n).toBe(12);
  });

  it('AC-016: reejecutar la migración no cambia el catálogo (idempotente)', async () => {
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

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadConfig } from '../../src/config/env.js';
import { Database } from '../../src/database/Database.js';

const MIGRACION_013 = fileURLToPath(
  new URL('../../db/migrations/013_delivery_actions.sql', import.meta.url),
);
const MIGRACION_014 = fileURLToPath(
  new URL('../../db/migrations/014_delivery_calificar.sql', import.meta.url),
);

const count = async (db: Database, sql: string): Promise<number> => {
  const result = await db.query<{ n: number }>(sql);
  return result.rows[0]!.n;
};

/** La DML 014 añade CALIFICAR_PEDIDO y ajusta ASIGNAR_REPARTIDOR (Art. 9.5). */
describe('migración 014_delivery_calificar (integración)', () => {
  let db: Database;

  const aplicar = async (): Promise<void> => {
    await db.query(readFileSync(MIGRACION_013, 'utf8'));
    await db.query(readFileSync(MIGRACION_014, 'utf8'));
  };

  beforeAll(async () => {
    db = new Database(loadConfig());
    await aplicar();
  });

  afterAll(async () => {
    await db.close();
  });

  it('la migración es solo DML', () => {
    const sql = readFileSync(MIGRACION_014, 'utf8');
    expect(sql).not.toMatch(/\b(ALTER|DROP|TRUNCATE|CREATE)\b/i);
    expect(sql).toMatch(/INSERT INTO metodo/i);
    expect(sql).toMatch(/permiso_metodo/i);
  });

  it('siembra el método calificar en Delivery/Pedidos', async () => {
    const result = await db.query<{ clase: string; metodo: string }>(
      `SELECT c.nombre AS clase, m.nombre AS metodo
       FROM metodo m
       JOIN clase c ON c.id = m.clase_id
       JOIN subsistema s ON s.id = c.subsistema_id
       WHERE s.nombre = 'Delivery' AND m.action = 'CALIFICAR_PEDIDO'`,
    );
    expect(result.rows).toEqual([{ clase: 'Pedidos', metodo: 'calificar' }]);
  });

  it('concede la action solo a ClienteDelivery y Superusuario', async () => {
    const result = await db.query<{ nombre_perfil: string }>(
      `SELECT p.nombre_perfil
       FROM permiso_metodo pm
       JOIN metodo m ON m.id = pm.metodo_id
       JOIN perfil p ON p.id = pm.perfil_id
       WHERE m.action = 'CALIFICAR_PEDIDO'
       ORDER BY p.nombre_perfil`,
    );
    expect(result.rows.map((fila) => fila.nombre_perfil)).toEqual([
      'ClienteDelivery',
      'Superusuario',
    ]);
  });

  it('actualiza la descripción de ASIGNAR_REPARTIDOR', async () => {
    const result = await db.query<{ descripcion: string }>(
      "SELECT descripcion FROM metodo WHERE action = 'ASIGNAR_REPARTIDOR'",
    );
    expect(result.rows[0]?.descripcion).toContain('sigue SOLICITADO hasta EN_CURSO');
  });

  it('el catálogo queda en 60 actions y 181 permisos', async () => {
    expect(await count(db, 'SELECT count(*)::int AS n FROM metodo')).toBe(60);
    expect(await count(db, 'SELECT count(*)::int AS n FROM permiso_metodo')).toBe(181);
  });

  it('reejecutar 014 no cambia el catálogo', async () => {
    const antes = await count(db, 'SELECT count(*)::int AS n FROM permiso_metodo');
    await db.query(readFileSync(MIGRACION_014, 'utf8'));
    expect(await count(db, 'SELECT count(*)::int AS n FROM permiso_metodo')).toBe(antes);
  });
});

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadConfig } from '../../src/config/env.js';
import { Database } from '../../src/database/Database.js';

const MIGRATION = fileURLToPath(
  new URL('../../db/migrations/013_delivery_actions.sql', import.meta.url),
);

const TODOS = [
  'Pasajero',
  'Conductor',
  'OperadorFlota',
  'Superusuario',
  'ClienteDelivery',
  'Repartidor',
  'Comercio',
  'Soporte',
  'Auditor',
] as const;
const DUENO = ['ClienteDelivery', 'Superusuario'] as const;
const OPERACION = ['Repartidor', 'Superusuario', 'OperadorFlota', 'Soporte'] as const;
const REPARTIDOR = ['Repartidor', 'Superusuario'] as const;
const COMERCIO = ['Comercio', 'Superusuario', 'Soporte'] as const;
const ADMIN = ['Superusuario'] as const;

const METODOS = [
  { action: 'GET_DELIVERY_CONTEXT', clase: 'Contexto', metodo: 'miContexto', perfiles: TODOS },
  {
    action: 'LISTAR_COMERCIOS_ACTIVOS',
    clase: 'Comercios',
    metodo: 'listarActivos',
    perfiles: TODOS,
  },
  { action: 'BUSCAR_COMERCIO', clase: 'Comercios', metodo: 'buscarPorNombre', perfiles: TODOS },
  { action: 'CREAR_PEDIDO', clase: 'Pedidos', metodo: 'crear', perfiles: DUENO },
  { action: 'OBTENER_PEDIDO', clase: 'Pedidos', metodo: 'obtener', perfiles: DUENO },
  { action: 'LISTAR_MIS_PEDIDOS', clase: 'Pedidos', metodo: 'listarMios', perfiles: DUENO },
  { action: 'LISTAR_MIS_DIRECCIONES', clase: 'Direcciones', metodo: 'listarMias', perfiles: DUENO },
  { action: 'AGREGAR_DIRECCION', clase: 'Direcciones', metodo: 'agregar', perfiles: DUENO },
  {
    action: 'LISTAR_PEDIDOS_POR_ESTADO',
    clase: 'Pedidos',
    metodo: 'listarPorEstado',
    perfiles: OPERACION,
  },
  {
    action: 'CAMBIAR_ESTADO_PEDIDO',
    clase: 'Pedidos',
    metodo: 'cambiarEstado',
    perfiles: OPERACION,
  },
  {
    action: 'ASIGNAR_REPARTIDOR',
    clase: 'Pedidos',
    metodo: 'asignarRepartidor',
    perfiles: OPERACION,
  },
  {
    action: 'LISTAR_PEDIDOS_POR_COMERCIO',
    clase: 'Pedidos',
    metodo: 'listarPorComercio',
    perfiles: COMERCIO,
  },
  {
    action: 'MI_ESTADO_REPARTIDOR',
    clase: 'Repartidores',
    metodo: 'miEstado',
    perfiles: REPARTIDOR,
  },
  {
    action: 'ACTUALIZAR_DISPONIBILIDAD_REPARTIDOR',
    clase: 'Repartidores',
    metodo: 'actualizarDisponibilidad',
    perfiles: REPARTIDOR,
  },
  { action: 'CREAR_COMERCIO', clase: 'Comercios', metodo: 'crear', perfiles: ADMIN },
] as const;

const ACTIONS = METODOS.map((entry) => entry.action);

const count = async (db: Database, sql: string, params?: unknown[]): Promise<number> => {
  const result = await db.query<{ n: number }>(sql, params);
  return result.rows[0]!.n;
};

/**
 * T-015: la migración `013_delivery_actions.sql` siembra el subsistema
 * `Delivery`, 5 clases, 15 actions y 57 permisos. Solo DML, idempotente y hacia
 * adelante, contra Neon de desarrollo (Art. 1.3, 9.5, ADR-0001). La matriz
 * amplía la aprobación original de Q1 (solo GET_DELIVERY_CONTEXT, 45/131) a las
 * 15 actions implementadas en api-delivery.
 */
describe('migración 013_delivery_actions (integración)', () => {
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

  it('T-015: la migración es solo DML', () => {
    const sql = readFileSync(MIGRATION, 'utf8');
    expect(sql).not.toMatch(/\b(ALTER|DROP|TRUNCATE|CREATE)\b/i);
    expect(sql).toMatch(/INSERT INTO metodo/i);
    expect(sql).toMatch(/permiso_metodo/i);
  });

  it('T-015: crea el subsistema Delivery y sus 5 clases', async () => {
    const result = await db.query<{ clase: string }>(
      `SELECT c.nombre AS clase
       FROM clase c JOIN subsistema s ON s.id = c.subsistema_id
       WHERE s.nombre = 'Delivery' ORDER BY c.nombre`,
    );
    expect(result.rows.map((fila) => fila.clase)).toEqual([
      'Comercios',
      'Contexto',
      'Direcciones',
      'Pedidos',
      'Repartidores',
    ]);
  });

  it('T-015: siembra los 15 métodos con los nombres del BO reflejable', async () => {
    const result = await db.query<{ action: string; clase: string; metodo: string }>(
      `SELECT m.action, c.nombre AS clase, m.nombre AS metodo
       FROM metodo m
       JOIN clase c ON c.id = m.clase_id
       JOIN subsistema s ON s.id = c.subsistema_id
       WHERE s.nombre = 'Delivery' ORDER BY m.action`,
    );
    expect(result.rows).toEqual(
      METODOS.map(({ action, clase, metodo }) => ({ action, clase, metodo })).sort((a, b) =>
        a.action.localeCompare(b.action),
      ),
    );
  });

  it('T-015: la matriz queda exactamente en 57 permisos', async () => {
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
    expect(result.rows).toHaveLength(57);
  });

  it('AC-013: las 15 actions de 013 quedan sembradas aunque exista 014', async () => {
    expect(
      await count(db, `SELECT count(*)::int AS n FROM metodo m WHERE m.action = ANY($1::text[])`, [
        [...ACTIONS],
      ]),
    ).toBe(15);
    expect(
      await count(
        db,
        `SELECT count(*)::int AS n
         FROM permiso_metodo pm JOIN metodo m ON m.id = pm.metodo_id
         WHERE m.action = ANY($1::text[])`,
        [[...ACTIONS]],
      ),
    ).toBe(57);
  });

  it('T-015: reejecutar la migración no cambia el catálogo (idempotente)', async () => {
    const snapshot = async () => ({
      subsistemas: await count(db, 'SELECT count(*)::int AS n FROM subsistema'),
      clases: await count(db, 'SELECT count(*)::int AS n FROM clase'),
      metodos: await count(db, 'SELECT count(*)::int AS n FROM metodo'),
      permisos: await count(db, 'SELECT count(*)::int AS n FROM permiso_metodo'),
    });

    const antes = await snapshot();
    await aplicar();
    expect(await snapshot()).toEqual(antes);
  });
});

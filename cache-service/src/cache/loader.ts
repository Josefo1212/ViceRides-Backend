import { readFileSync } from 'node:fs';
import type { QueryResultRow } from 'pg';
import { parse } from 'yaml';
import { z } from 'zod';
import type { Database } from '../database/Database.js';
import { permissionKey } from '../services/PermissionKeyService.js';

const queryDefinitionSchema = z.object({
  description: z.string().min(1).optional(),
  sql: z.string().min(1),
  params: z.array(z.string().min(1)).default([]),
});

/** Placeholder más alto usado en el SQL (`$1` → 1; sin placeholders → 0). */
const highestPlaceholder = (sql: string): number => {
  let highest = 0;
  for (const match of sql.matchAll(/\$(\d+)/g)) {
    const index = Number(match[1]);
    if (index > highest) highest = index;
  }
  return highest;
};

const queryCatalogSchema = z
  .record(z.string(), queryDefinitionSchema)
  .superRefine((catalog, ctx) => {
    for (const [name, definition] of Object.entries(catalog)) {
      const highest = highestPlaceholder(definition.sql);
      if (highest !== definition.params.length) {
        ctx.addIssue({
          code: 'custom',
          message: `"${name}" usa $${highest} pero declara ${definition.params.length} parámetro(s)`,
        });
      }
    }
  });

/** Una sentencia SQL parametrizada del catálogo. */
export type QueryDefinition = z.infer<typeof queryDefinitionSchema>;
/** Catálogo completo (`NOMBRE_DE_QUERY` → definición). */
export type QueryCatalog = z.infer<typeof queryCatalogSchema>;

/** Valida un catálogo ya parseado. Lanza si la forma o los `$n` no cuadran. */
export const parseQueryCatalog = (source: string): QueryCatalog =>
  queryCatalogSchema.parse(parse(source) ?? {});

/** Lee y valida el `queries.yaml` del servicio (SQL parametrizado, sin ORM). */
export const loadQueryCatalog = (filePath: string): QueryCatalog =>
  parseQueryCatalog(readFileSync(filePath, 'utf8'));

/**
 * Ordena los valores por el nombre de parámetro declarado en la consulta
 * (`params` está en el orden de `$1..$n`). Lanza si falta un valor.
 */
export const bind = (definition: QueryDefinition, values: Record<string, unknown>): unknown[] =>
  definition.params.map((name) => {
    if (!(name in values)) {
      throw new Error(`Falta el parámetro "${name}" de la consulta`);
    }
    return values[name];
  });

/** Una `action` resuelta a su subsistema/clase/método (Art. 3.3). */
export interface ActionDescriptor {
  readonly subsistema: string;
  readonly clase: string;
  readonly metodo: string;
}

/**
 * Vista inmutable del RBAC en RAM. Se construye entera y se **sustituye por
 * referencia** (cambio atómico, FR-008).
 */
export interface CacheSnapshot {
  readonly actionMap: ReadonlyMap<string, ActionDescriptor>;
  readonly permissionMethodMap: ReadonlyMap<string, true>;
}

interface ActionRow extends QueryResultRow {
  action: string;
  subsistema: string;
  clase: string;
  metodo: string;
}

interface PermissionRow extends QueryResultRow {
  subsistema: string;
  clase: string;
  metodo: string;
  perfil_id: number;
}

const required = (catalog: QueryCatalog, name: string): QueryDefinition => {
  const definition = catalog[name];
  if (definition === undefined) {
    throw new Error(`Falta la consulta "${name}" en queries.yaml`);
  }
  return definition;
};

/**
 * Construye un `CacheSnapshot` nuevo desde la BD (solo `SELECT`). Se usa tanto
 * en la primera carga como en cada recarga (FR-006, FR-007).
 */
export const buildSnapshot = async (
  db: Database,
  queries: QueryCatalog,
): Promise<CacheSnapshot> => {
  const actionQuery = required(queries, 'CargarActionMap');
  const permissionQuery = required(queries, 'CargarPermissionMethodMap');

  const [acciones, permisos] = await Promise.all([
    db.query<ActionRow>(actionQuery.sql, bind(actionQuery, {})),
    db.query<PermissionRow>(permissionQuery.sql, bind(permissionQuery, {})),
  ]);

  const actionMap = new Map<string, ActionDescriptor>();
  for (const row of acciones.rows) {
    actionMap.set(row.action, {
      subsistema: row.subsistema,
      clase: row.clase,
      metodo: row.metodo,
    });
  }

  const permissionMethodMap = new Map<string, true>();
  for (const row of permisos.rows) {
    permissionMethodMap.set(
      permissionKey(row.subsistema, row.clase, row.metodo, row.perfil_id),
      true,
    );
  }

  return { actionMap, permissionMethodMap };
};

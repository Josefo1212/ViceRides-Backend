import { readFileSync } from 'node:fs';
import { parse } from 'yaml';
import { z } from 'zod';

/**
 * Catálogo de sentencias SQL parametrizadas del subsistema Trips (Art. 2.5).
 *
 * Copia del patrón de `auth-service` (`bo/<Subsistema>/loader.ts`): las utilidades
 * se duplican por servicio (Art. 1.5). El loader valida al arrancar que el `$n`
 * más alto de cada SQL coincide con `params.length`.
 */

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

/** Lee y valida el `queries.yaml` de un subsistema (SQL parametrizado, sin ORM). */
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

/** Devuelve la definición de una consulta del catálogo o lanza si falta. */
export const requireQuery = (catalog: QueryCatalog, name: string): QueryDefinition => {
  const definition = catalog[name];
  if (definition === undefined) {
    throw new Error(`Consulta "${name}" ausente del catálogo de Trips`);
  }
  return definition;
};

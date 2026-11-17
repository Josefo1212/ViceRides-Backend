import { readFileSync } from 'node:fs';
import { parse } from 'yaml';
import { z } from 'zod';

const queryDefinitionSchema = z.object({
  sql: z.string().min(1),
  params: z.array(z.string().min(1)).default([]),
});

const queryCatalogSchema = z.record(z.string(), queryDefinitionSchema);

/** Una sentencia SQL parametrizada del catálogo. */
export type QueryDefinition = z.infer<typeof queryDefinitionSchema>;
/** Catálogo completo (`NOMBRE_DE_QUERY` → definición). */
export type QueryCatalog = z.infer<typeof queryCatalogSchema>;

/** Valida un catálogo ya parseado. Lanza si la forma no es la esperada. */
export const parseQueryCatalog = (source: string): QueryCatalog =>
  queryCatalogSchema.parse(parse(source) ?? {});

/**
 * Lee y valida el `queries.yaml` de un subsistema (SQL parametrizado, sin ORM).
 * Los BO de 002–004 registran aquí sus consultas.
 */
export const loadQueryCatalog = (filePath: string): QueryCatalog =>
  parseQueryCatalog(readFileSync(filePath, 'utf8'));

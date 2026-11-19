import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadQueryCatalog } from '../../src/bo/Trips/loader.js';
import { loadConfig } from '../../src/config/env.js';

const QUERIES = fileURLToPath(new URL('../../src/bo/Trips/queries.yaml', import.meta.url));

const catalog = loadQueryCatalog(QUERIES);

// Neon: la cadena directa (sin "-pooler") admite `PREPARE` con nombre, igual que
// el runner de migraciones.
const directUrl = loadConfig().DATABASE_URL.replace('-pooler', '');

/**
 * AC-014 (Art. 6.5): cada sentencia del catálogo se compila (`PREPARE`) contra la
 * BD de desarrollo real, de modo que una tabla o columna inexistente se detecta
 * sin ejecutar la sentencia ni escribir datos (la transacción se revierte).
 */
describe('bo/Trips/queries.yaml contra la BD real', () => {
  const client = new pg.Client({ connectionString: directUrl });

  beforeAll(async () => {
    await client.connect();
    await client.query('BEGIN');
  });

  afterAll(async () => {
    await client.query('ROLLBACK');
    await client.end();
  });

  for (const [name, definition] of Object.entries(catalog)) {
    it(`AC-014: ${name} compila contra la BD`, async () => {
      const prepared = `chk_${name}`;
      await client.query(`PREPARE ${prepared} AS ${definition.sql}`);
      await client.query(`DEALLOCATE ${prepared}`);
      expect(definition.params.length).toBeGreaterThanOrEqual(0);
    });
  }
});

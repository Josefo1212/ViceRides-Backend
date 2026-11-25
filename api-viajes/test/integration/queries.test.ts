import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadQueryCatalog } from '../../src/bo/Trips/loader.js';
import { loadQueryCatalog as loadFleetCatalog } from '../../src/bo/Fleet/loader.js';
import { loadConfig } from '../../src/config/env.js';

const CATALOGOS = [
  {
    label: 'Trips',
    ac: 'AC-018',
    catalog: loadQueryCatalog(
      fileURLToPath(new URL('../../src/bo/Trips/queries.yaml', import.meta.url)),
    ),
  },
  {
    label: 'Fleet',
    ac: 'AC-020',
    catalog: loadFleetCatalog(
      fileURLToPath(new URL('../../src/bo/Fleet/queries.yaml', import.meta.url)),
    ),
  },
] as const;

// Neon: la cadena directa (sin "-pooler") admite `PREPARE` con nombre, igual que
// el runner de migraciones.
const directUrl = loadConfig().DATABASE_URL.replace('-pooler', '');

/**
 * AC-018/AC-020 (Art. 6.5): cada sentencia de los catálogos se compila
 * (`PREPARE`) contra la BD de desarrollo real, de modo que una tabla o columna
 * inexistente se detecta sin ejecutar la sentencia ni escribir datos (la
 * transacción se revierte).
 */
for (const { label, ac, catalog } of CATALOGOS) {
  describe(`bo/${label}/queries.yaml contra la BD real`, () => {
    const client = new pg.Client({ connectionString: directUrl });

    beforeAll(async () => {
      await client.connect();
      await client.query('BEGIN');
    });

    afterAll(async () => {
      await client.query('ROLLBACK');
      await client.end();
    });

    if (label === 'Trips') {
      it('AC-014: el catálogo contiene 38 sentencias (011 + 013 + 014 + 015 + 016)', () => {
        expect(Object.keys(catalog)).toHaveLength(38);
        for (const nombre of [
          'ObtenerViajeParaCalificacion',
          'ActualizarCalificacionViaje',
          'BloquearConductor',
          'ActualizarConductorCalificacion',
          'ListarCalificacionesPasajero',
          'ContarCalificacionesPasajero',
        ]) {
          expect(Object.keys(catalog), nombre).toContain(nombre);
        }
      });
    }

    for (const [name, definition] of Object.entries(catalog)) {
      it(`${ac}: ${name} compila contra la BD`, async () => {
        const prepared = `chk_${name}`;
        await client.query(`PREPARE ${prepared} AS ${definition.sql}`);
        await client.query(`DEALLOCATE ${prepared}`);
        expect(definition.params.length).toBeGreaterThanOrEqual(0);
      });
    }
  });
}

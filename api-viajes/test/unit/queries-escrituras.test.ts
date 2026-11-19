import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { loadQueryCatalog } from '../../src/bo/Trips/loader.js';

const QUERIES = fileURLToPath(new URL('../../src/bo/Trips/queries.yaml', import.meta.url));

/** Tablas ajenas a `api-viajes`: identidad, RBAC y geografía (Art. 1.3). */
const TABLAS_AJENAS = [
  'ciudad',
  'entidad_federal',
  'persona',
  'usuario',
  'perfil',
  'usuario_perfil',
  'subsistema',
  'clase',
  'metodo',
  'permiso_metodo',
  'sesion',
  'auditoria',
  'menu',
  'opcion',
  'permiso_opcion',
];

/** Tablas destino de `INSERT`/`UPDATE`/`DELETE` en un SQL. */
const tablasEscritas = (sql: string): string[] => {
  const destinos: string[] = [];
  for (const match of sql.matchAll(/\b(?:INSERT\s+INTO|UPDATE|DELETE\s+FROM)\s+([a-z_]+)/gi)) {
    destinos.push(match[1]!.toLowerCase());
  }
  return destinos;
};

/**
 * FR-014/AC-015 (Art. 1.3): `api-viajes` solo escribe su propia tabla (`zona`).
 * `ciudad`/`entidad_federal` y las tablas de identidad/RBAC nunca se escriben.
 */
describe('bo/Trips/queries.yaml — escrituras', () => {
  const catalog = loadQueryCatalog(QUERIES);

  it('la única tabla escrita es `zona`', () => {
    for (const [name, definition] of Object.entries(catalog)) {
      for (const destino of tablasEscritas(definition.sql)) {
        expect(destino, `${name} escribe en "${destino}"`).toBe('zona');
      }
    }
  });

  it('ninguna sentencia escribe en tablas ajenas (identidad/RBAC/geografía)', () => {
    for (const [name, definition] of Object.entries(catalog)) {
      const destinos = tablasEscritas(definition.sql);
      for (const ajena of TABLAS_AJENAS) {
        expect(destinos, `${name} no debe escribir en "${ajena}"`).not.toContain(ajena);
      }
    }
  });
});

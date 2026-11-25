import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { loadQueryCatalog } from '../../src/bo/Auditoria/loader.js';

const AUDITORIA_QUERIES = fileURLToPath(
  new URL('../../src/bo/Auditoria/queries.yaml', import.meta.url),
);

/**
 * AC-017 (unidad): el catálogo del subsistema Auditoria es append-only: una sola
 * consulta `InsertarEvento` cuyo SQL empieza por `INSERT` y nunca contiene
 * `UPDATE` ni `DELETE` (Art. 2.4).
 */
describe('bo/Auditoria/loader', () => {
  it('AC-017: solo trae InsertarEvento', () => {
    const catalog = loadQueryCatalog(AUDITORIA_QUERIES);
    expect(Object.keys(catalog)).toEqual(['InsertarEvento']);
  });

  it('AC-017: el SQL es un INSERT sin UPDATE ni DELETE', () => {
    const catalog = loadQueryCatalog(AUDITORIA_QUERIES);
    const sql = catalog.InsertarEvento?.sql ?? '';
    expect(sql.trimStart().toUpperCase().startsWith('INSERT')).toBe(true);
    expect(sql.toUpperCase()).not.toContain('UPDATE');
    expect(sql.toUpperCase()).not.toContain('DELETE');
  });

  it('AC-017: declara los 10 parámetros del INSERT', () => {
    const catalog = loadQueryCatalog(AUDITORIA_QUERIES);
    expect(catalog.InsertarEvento?.params).toEqual([
      'evento',
      'resultado',
      'usuarioId',
      'actorHash',
      'accion',
      'motivo',
      'objetivoUsuarioId',
      'objetivoPerfilId',
      'ip',
      'requestId',
    ]);
  });
});

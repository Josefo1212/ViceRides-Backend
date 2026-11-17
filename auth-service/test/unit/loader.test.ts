import { describe, expect, it } from 'vitest';
import { parseQueryCatalog } from '../../src/bo/Security/loader.js';

describe('bo/Security/loader', () => {
  it('acepta un catálogo vacío', () => {
    expect(parseQueryCatalog('')).toEqual({});
  });

  it('valida una consulta con parámetros', () => {
    const catalog = parseQueryCatalog(
      'ObtenerUsuario:\n  sql: "SELECT 1 WHERE id = $1"\n  params: [id]\n',
    );
    expect(catalog.ObtenerUsuario?.sql).toContain('SELECT 1');
    expect(catalog.ObtenerUsuario?.params).toEqual(['id']);
  });

  it('rechaza un catálogo con forma inválida', () => {
    expect(() => parseQueryCatalog('Rota:\n  params: [id]\n')).toThrowError();
  });
});

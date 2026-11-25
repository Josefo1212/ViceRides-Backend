import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { loadQueryCatalog as loadSecurityCatalog } from '../../src/bo/Security/loader.js';
import { bind, loadQueryCatalog, parseQueryCatalog } from '../../src/bo/Session/loader.js';

const SESSION_QUERIES = fileURLToPath(
  new URL('../../src/bo/Session/queries.yaml', import.meta.url),
);
const SECURITY_QUERIES = fileURLToPath(
  new URL('../../src/bo/Security/queries.yaml', import.meta.url),
);

describe('bo/Session/loader', () => {
  it('acepta un catálogo vacío', () => {
    expect(parseQueryCatalog('')).toEqual({});
  });

  it('valida una consulta con parámetros y descripción opcional', () => {
    const catalog = parseQueryCatalog(
      'ObtenerUsuario:\n  description: "por id"\n  sql: "SELECT 1 WHERE id = $1"\n  params: [id]\n',
    );
    expect(catalog.ObtenerUsuario?.sql).toContain('SELECT 1');
    expect(catalog.ObtenerUsuario?.params).toEqual(['id']);
    expect(catalog.ObtenerUsuario?.description).toBe('por id');
  });

  it('rechaza un catálogo con forma inválida', () => {
    expect(() => parseQueryCatalog('Rota:\n  params: [id]\n')).toThrowError();
  });

  it('T-004/NFR-004: rechaza un $n que no cuadra con params', () => {
    expect(() =>
      parseQueryCatalog('Mala:\n  sql: "SELECT 1 WHERE id = $2"\n  params: [id]\n'),
    ).toThrowError(/Mala/);
    expect(() =>
      parseQueryCatalog('Mala:\n  sql: "SELECT 1 WHERE id = $1 AND x = $2"\n  params: [id]\n'),
    ).toThrowError(/Mala/);
  });

  it('T-004: bind ordena los valores por el nombre declarado', () => {
    const catalog = parseQueryCatalog(
      'Inserta:\n  sql: "INSERT INTO t (a, b) VALUES ($1, $2)"\n  params: [a, b]\n',
    );
    const definition = catalog.Inserta;
    expect(definition).toBeDefined();
    expect(bind(definition!, { b: 2, a: 1 })).toEqual([1, 2]);
    expect(() => bind(definition!, { a: 1 })).toThrowError(/b/);
  });

  it('T-004/Art. 6.5: el queries.yaml de Session es válido y trae la autenticación', () => {
    const catalog = loadQueryCatalog(SESSION_QUERIES);
    expect(Object.keys(catalog)).toEqual(
      expect.arrayContaining([
        'InsertarPersona',
        'InsertarUsuario',
        'AsignarPerfilPorNombre',
        'ObtenerPerfiles',
        'BuscarCredenciales',
        'RegistrarIntentoFallido',
        'ReiniciarIntentos',
        'InsertarRefreshToken',
        'BuscarRefreshTokenBloqueando',
        'BuscarRefreshToken',
        'RevocarRefreshToken',
        'RevocarFamilia',
        'ObtenerUsuarioSesion',
      ]),
    );
    // 005/T-008: el catálogo de RBAC local ya no existe (vive en cache-service).
    expect(Object.keys(catalog)).not.toContain('CargarActionMap');
    expect(Object.keys(catalog)).not.toContain('CargarPermissionMethodMap');
  });
});

describe('bo/Security/loader', () => {
  it('T-004/Art. 6.5: el queries.yaml de Security es válido y ya no trae sesión', () => {
    const catalog = loadSecurityCatalog(SECURITY_QUERIES);
    expect(Object.keys(catalog)).toEqual(
      expect.arrayContaining(['ListarSubsistemas', 'ListarPerfilesAdmin', 'InsertarPerfil']),
    );
    // La autenticación y las sesiones viven en el subsistema Session.
    expect(Object.keys(catalog)).not.toContain('BuscarCredenciales');
    expect(Object.keys(catalog)).not.toContain('InsertarRefreshToken');
  });
});

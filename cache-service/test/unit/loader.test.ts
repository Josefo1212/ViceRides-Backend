import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  buildSnapshot,
  loadQueryCatalog,
  parseQueryCatalog,
  type CacheSnapshot,
} from '../../src/cache/loader.js';
import type { Database } from '../../src/database/Database.js';

const QUERIES_PATH = fileURLToPath(new URL('../../src/cache/queries.yaml', import.meta.url));

describe('cache/loader', () => {
  it('NFR-003: valida la forma del catálogo y los $n vs params.length', () => {
    expect(parseQueryCatalog('Uno:\n  sql: "SELECT 1"')).toEqual({
      Uno: { sql: 'SELECT 1', params: [] },
    });

    expect(() => parseQueryCatalog('Uno:\n  sql: "SELECT $1"')).toThrowError(/Uno/);
    expect(() => parseQueryCatalog('Uno:\n  params: [a]\n  sql: "SELECT 1"')).toThrowError(/Uno/);
    expect(() => parseQueryCatalog('Uno:\n  sql: ""')).toThrowError();
  });

  it('NFR-003: el catálogo real incluye las dos consultas de solo lectura', () => {
    const catalog = loadQueryCatalog(QUERIES_PATH);
    expect(Object.keys(catalog).sort()).toEqual(['CargarActionMap', 'CargarPermissionMethodMap']);
    expect(catalog.CargarActionMap?.sql).toMatch(/^\s*SELECT/i);
    expect(catalog.CargarPermissionMethodMap?.sql).toMatch(/^\s*SELECT/i);
  });

  it('AC-005/AC-006: buildSnapshot mapea filas a actionMap y permissionMethodMap', async () => {
    const db = {
      query: async (sql: string) =>
        sql.includes('permiso_metodo')
          ? {
              rows: [{ subsistema: 'Security', clase: 'Perfil', metodo: 'miPerfil', perfil_id: 3 }],
            }
          : {
              rows: [
                {
                  action: 'GET_MY_PROFILE',
                  subsistema: 'Security',
                  clase: 'Perfil',
                  metodo: 'miPerfil',
                },
              ],
            },
    } as unknown as Database;

    const snapshot: CacheSnapshot = await buildSnapshot(db, loadQueryCatalog(QUERIES_PATH));

    expect(snapshot.actionMap.get('GET_MY_PROFILE')).toEqual({
      subsistema: 'Security',
      clase: 'Perfil',
      metodo: 'miPerfil',
    });
    expect(snapshot.permissionMethodMap.has('Security_Perfil_miPerfil_3')).toBe(true);
    expect(snapshot.permissionMethodMap.size).toBe(1);
  });

  it('NFR-003: falla si falta una consulta requerida en el catálogo', async () => {
    const db = { query: async () => ({ rows: [] }) } as unknown as Database;
    await expect(buildSnapshot(db, {})).rejects.toThrowError(/CargarActionMap/);
  });
});

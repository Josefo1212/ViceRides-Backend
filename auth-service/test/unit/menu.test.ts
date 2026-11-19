import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { loadQueryCatalog } from '../../src/bo/Security/loader.js';
import { Menu } from '../../src/bo/Security/Menu.js';
import type { Database } from '../../src/database/Database.js';
import { ErrorNegocio } from '../../src/errors/ErrorNegocio.js';
import type { UserContext } from '../../src/lib/context.js';

const QUERIES_PATH = fileURLToPath(new URL('../../src/bo/Security/queries.yaml', import.meta.url));

interface FilaMenu {
  id: number;
  nombre: string;
  ruta_frontend: string;
  descripcion: string | null;
  orden: number;
  subsistema: string;
  menu: string | null;
  icono: string | null;
  menu_orden: number | null;
}

const fila = (over: Partial<FilaMenu> = {}): FilaMenu => ({
  id: 1,
  nombre: 'Solicitar viaje',
  ruta_frontend: '/viajes/solicitar',
  descripcion: null,
  orden: 0,
  subsistema: 'Trips',
  menu: 'Viajes',
  icono: 'car',
  menu_orden: 0,
  ...over,
});

/** `Database` falsa: registra los `params` recibidos y devuelve filas fijas. */
const fakeDb = (rows: FilaMenu[] = []): { db: Database; llamadas: { params?: unknown[] }[] } => {
  const llamadas: { params?: unknown[] }[] = [];
  const db = {
    query: async (_sql: string, params?: unknown[]) => {
      llamadas.push({ params });
      return { rows, rowCount: rows.length, command: 'SELECT', oid: 0, fields: [] };
    },
  } as unknown as Database;
  return { db, llamadas };
};

const ctx = (perfiles: number[]): UserContext => ({
  usuarioId: '00000000-0000-0000-0000-000000000001',
  email: 'menu@example.com',
  perfiles,
  requestId: 'req-menu',
});

describe('bo/Security/Menu', () => {
  it('AC-006: ObtenerMenuPerfiles es un SELECT parametrizado por `perfilIds`', () => {
    const catalogo = loadQueryCatalog(QUERIES_PATH);
    const query = catalogo.ObtenerMenuPerfiles;
    expect(query).toBeDefined();
    expect(query!.sql.trim().toUpperCase().startsWith('SELECT')).toBe(true);
    expect(query!.params).toEqual(['perfilIds']);
    expect(query!.sql).toContain('ANY($1::int[])');
    expect(query!.sql.toUpperCase()).not.toContain('DELETE');
    expect(query!.sql.toUpperCase()).not.toContain('UPDATE');
  });

  it('AC-002: sin profileId usa la unión de la sesión y traduce a camelCase', async () => {
    const { db, llamadas } = fakeDb([fila()]);
    const data = await new Menu(db, ctx([2, 3])).miMenu({});

    expect(llamadas[0]!.params).toEqual([[2, 3]]);
    expect(data.options).toEqual([
      {
        id: 1,
        name: 'Solicitar viaje',
        route: '/viajes/solicitar',
        description: null,
        subsystem: 'Trips',
        menu: 'Viajes',
        icon: 'car',
      },
    ]);
  });

  it('AC-002: con profileId de la sesión consulta solo ese perfil', async () => {
    const { db, llamadas } = fakeDb([]);
    const data = await new Menu(db, ctx([2, 3])).miMenu({ profileId: 3 });

    expect(llamadas[0]!.params).toEqual([[3]]);
    expect(data.options).toEqual([]);
  });

  it('AC-002: una opción sin menú devuelve menu/icon null', async () => {
    const { db } = fakeDb([fila({ menu: null, icono: null, menu_orden: null })]);
    const data = await new Menu(db, ctx([2])).miMenu({});
    expect(data.options[0]).toMatchObject({ menu: null, icon: null });
  });

  it('AC-003: profileId ajeno lanza 403 sin consultar la base', async () => {
    const { db, llamadas } = fakeDb([]);
    const menu = new Menu(db, ctx([2]));
    await expect(menu.miMenu({ profileId: 9 })).rejects.toBeInstanceOf(ErrorNegocio);
    await expect(menu.miMenu({ profileId: 9 })).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect(llamadas).toHaveLength(0);
  });

  it('AC-005: una sesión sin perfiles devuelve [] sin consultar la base', async () => {
    const { db, llamadas } = fakeDb([]);
    const data = await new Menu(db, ctx([])).miMenu({});
    expect(data.options).toEqual([]);
    expect(llamadas).toHaveLength(0);
  });
});

import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { loadQueryCatalog } from '../../src/bo/Session/loader.js';
import { Usuario, type UsuarioDeps } from '../../src/bo/Session/Usuario.js';
import type { Database } from '../../src/database/Database.js';

const QUERIES_PATH = fileURLToPath(new URL('../../src/bo/Session/queries.yaml', import.meta.url));
const queries = loadQueryCatalog(QUERIES_PATH);

/** El BO solo usa `queries` en los métodos de contexto; el resto es opaco. */
const deps = { queries } as unknown as UsuarioDeps;

interface Llamada {
  sql: string;
  params?: unknown[];
}

/** `Database` falsa: devuelve resultados en cola y registra las llamadas. */
const fakeDb = (results: { rows: unknown[] }[]): { db: Database; llamadas: Llamada[] } => {
  const llamadas: Llamada[] = [];
  let i = 0;
  const db = {
    query: async (sql: string, params?: unknown[]) => {
      llamadas.push({ sql, params });
      const resultado = results[i++] ?? { rows: [] };
      return {
        rows: resultado.rows,
        rowCount: resultado.rows.length,
        command: 'SELECT',
        oid: 0,
        fields: [],
      };
    },
  } as unknown as Database;
  return { db, llamadas };
};

const contextoRow = {
  id: 'usuario-1',
  activo: true,
  email: 'ana@example.com',
  ciudad_id: 7,
  ciudad: 'Caracas',
  entidad_federal: 'Distrito Capital',
  persona_id: 'persona-1',
  nombre_completo: 'Ana Pérez',
};

const perfilRow = { id: 3, nombre_perfil: 'Pasajero' };

describe('bo/Session/Usuario — contexto de identidad (012)', () => {
  it('AC-019: ObtenerContextoUsuario expone personaId/fullName; ObtenerContextosPersonas es un lote por ANY', () => {
    const contexto = queries.ObtenerContextoUsuario;
    expect(contexto).toBeDefined();
    expect(contexto!.sql.trim().toUpperCase().startsWith('SELECT')).toBe(true);
    expect(contexto!.sql).toContain('persona_id');
    expect(contexto!.sql).toContain('nombre_completo');

    const lote = queries.ObtenerContextosPersonas;
    expect(lote).toBeDefined();
    expect(lote!.params).toEqual(['personaIds']);
    expect(lote!.sql.trim().toUpperCase().startsWith('SELECT')).toBe(true);
    expect(lote!.sql).toContain('ANY($1::uuid[])');
    expect(lote!.sql).toContain('p.ciudad_id AS ciudad_id');
    expect(lote!.sql.toUpperCase()).not.toContain('DELETE');
    expect(lote!.sql.toUpperCase()).not.toContain('UPDATE');
    expect(lote!.sql.toUpperCase()).not.toContain('INSERT');
  });

  it('AC-019: obtenerContexto arma personaId y fullName', async () => {
    const { db, llamadas } = fakeDb([{ rows: [contextoRow] }, { rows: [perfilRow] }]);
    const contexto = await new Usuario(db, deps).obtenerContexto('usuario-1');

    expect(contexto).toMatchObject({
      userId: 'usuario-1',
      email: 'ana@example.com',
      personaId: 'persona-1',
      fullName: 'Ana Pérez',
      active: true,
    });
    expect(contexto?.perfiles).toEqual([{ id: 3, name: 'Pasajero' }]);
    expect(llamadas).toHaveLength(2);
  });

  it('AC-019: obtenerContextos([]) no toca la BD', async () => {
    const { db, llamadas } = fakeDb([]);
    const contexto = await new Usuario(db, deps).obtenerContextos([]);

    expect(contexto).toEqual([]);
    expect(llamadas).toHaveLength(0);
  });

  it('AC-019: obtenerContextos resuelve el lote en una sola consulta y marca found=false en los ausentes', async () => {
    const { db, llamadas } = fakeDb([
      {
        rows: [
          {
            persona_id: 'persona-1',
            usuario_id: 'usuario-1',
            activo: true,
            email: 'ana@example.com',
            nombre_completo: 'Ana Pérez',
            ciudad_id: 7,
          },
        ],
      },
    ]);
    const contexto = await new Usuario(db, deps).obtenerContextos(['persona-1', 'persona-2']);

    expect(llamadas).toHaveLength(1);
    expect(llamadas[0]!.params).toEqual([['persona-1', 'persona-2']]);
    expect(contexto).toEqual([
      {
        found: true,
        personaId: 'persona-1',
        userId: 'usuario-1',
        email: 'ana@example.com',
        fullName: 'Ana Pérez',
        active: true,
        ciudadId: 7,
      },
      {
        found: false,
        personaId: 'persona-2',
        userId: '',
        email: '',
        fullName: '',
        active: false,
        ciudadId: 0,
      },
    ]);
  });
});

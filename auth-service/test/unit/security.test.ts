import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { loadQueryCatalog } from '../../src/bo/Security/loader.js';
import type { Database } from '../../src/database/Database.js';
import { ErrorNegocio } from '../../src/errors/ErrorNegocio.js';
import type { UserContext } from '../../src/lib/context.js';
import {
  createSecurity,
  permissionKey,
  type ActionDescriptor,
} from '../../src/security/Security.js';

const QUERIES_PATH = fileURLToPath(new URL('../../src/bo/Security/queries.yaml', import.meta.url));
const FIXTURE_BO = fileURLToPath(new URL('./fixtures/bo', import.meta.url));
const queries = loadQueryCatalog(QUERIES_PATH);
const userContext: UserContext = {
  usuarioId: 'u-1',
  email: 'ana@example.com',
  perfiles: [2],
  requestId: 'req-1',
};

/** `Database` de prueba: responde filas según la sentencia (sin red). */
const fakeDb = (rows: { actions?: unknown[]; permissions?: unknown[] }): Database =>
  ({
    query: async (text: string) =>
      text.includes('permiso_metodo')
        ? { rows: rows.permissions ?? [] }
        : { rows: rows.actions ?? [] },
  }) as unknown as Database;

const descriptor = (metodo: string): ActionDescriptor => ({
  action: 'X',
  subsistema: 'Fixture',
  clase: 'Ejemplo',
  metodo,
});

describe('security/Security (motor)', () => {
  it('AC-001: refreshBo registra <Subsistema>_<Clase> en PascalCase y excluye auxiliares', () => {
    const security = createSecurity({ db: fakeDb({}), queries });
    security.refreshBo();
    const keys = [...security.boMap.keys()];
    expect(keys).toEqual(
      expect.arrayContaining(['Security_Usuario', 'Security_Sesion', 'Security_Perfil']),
    );
    expect(keys).not.toContain('Security_loader');
    expect(keys).not.toContain('Security_lockout');
    expect(keys).not.toContain('Security_queries');
    for (const key of keys) expect(key).toMatch(/^[A-Za-z0-9]+_[A-Z][A-Za-z0-9]*$/);
  });

  it('AC-002: executeMethod rechaza constructor y métodos no propios del prototipo', async () => {
    const security = createSecurity({ db: fakeDb({}), queries, boRoot: FIXTURE_BO });
    security.refreshBo();
    expect([...security.boMap.keys()]).toContain('Fixture_Ejemplo');
    await expect(
      security.executeMethod(descriptor('constructor'), {}, userContext),
    ).rejects.toBeInstanceOf(ErrorNegocio);
    await expect(
      security.executeMethod(descriptor('toString'), {}, userContext),
    ).rejects.toBeInstanceOf(ErrorNegocio);
    await expect(
      security.executeMethod(descriptor('hasOwnProperty'), {}, userContext),
    ).rejects.toBeInstanceOf(ErrorNegocio);
  });

  it('AC-002: executeMethod rechaza nombres inválidos y clases no registradas', async () => {
    const security = createSecurity({ db: fakeDb({}), queries, boRoot: FIXTURE_BO });
    security.refreshBo();
    await expect(
      security.executeMethod({ ...descriptor('eco'), subsistema: 'Bad-Name' }, {}, userContext),
    ).rejects.toBeInstanceOf(ErrorNegocio);
    await expect(
      security.executeMethod({ ...descriptor('eco'), clase: 'Nada' }, {}, userContext),
    ).rejects.toBeInstanceOf(ErrorNegocio);
  });

  it('AC-002: executeMethod instancia new Clase(db, userContext) y ejecuta el método', async () => {
    const security = createSecurity({ db: fakeDb({}), queries, boRoot: FIXTURE_BO });
    security.refreshBo();
    const data = await security.executeMethod(descriptor('eco'), { hola: 1 }, userContext);
    expect(data).toEqual({ params: { hola: 1 }, requestId: 'req-1' });
    expect(security.claseCache.has('Fixture_Ejemplo')).toBe(true);
  });

  it('AC-002/AC-013: propaga el ErrorNegocio que lanza el BO', async () => {
    const security = createSecurity({ db: fakeDb({}), queries, boRoot: FIXTURE_BO });
    security.refreshBo();
    await expect(
      security.executeMethod(descriptor('falla'), {}, userContext),
    ).rejects.toMatchObject({
      code: 'BAD_REQUEST',
    });
  });

  it('AC-003/AC-004: loadCaches llena ActionMap y PermissionMethodMap; deny by default', async () => {
    const security = createSecurity({
      db: fakeDb({
        actions: [
          { subsistema: 'Security', clase: 'Perfil', metodo: 'miPerfil', action: 'GET_MY_PROFILE' },
        ],
        permissions: [
          { subsistema: 'Security', clase: 'Perfil', metodo: 'miPerfil', perfil_id: 2 },
        ],
      }),
      queries,
    });
    await security.loadCaches();
    const resolved = security.resolveAction('GET_MY_PROFILE');
    expect(resolved).toEqual({
      action: 'GET_MY_PROFILE',
      subsistema: 'Security',
      clase: 'Perfil',
      metodo: 'miPerfil',
    });
    expect(security.resolveAction('NO_EXISTE')).toBeUndefined();
    expect(security.isAllowed(resolved!, [2])).toBe(true);
    expect(security.isAllowed(resolved!, [3, 9])).toBe(false);
    expect(
      security.permissionMethodMap.has(permissionKey('Security', 'Perfil', 'miPerfil', 2)),
    ).toBe(true);
    expect(
      security.permissionMethodMap.has(permissionKey('Security', 'Perfil', 'miPerfil', 3)),
    ).toBe(false);
  });
});

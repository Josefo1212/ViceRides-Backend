import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { Database } from '../../src/database/Database.js';
import { ErrorNegocio } from '../../src/errors/ErrorNegocio.js';
import type { UserContext } from '../../src/lib/context.js';
import { createSecurity, type ActionDescriptor } from '../../src/security/Security.js';

const FIXTURE_BO = fileURLToPath(new URL('./fixtures/bo', import.meta.url));
const userContext: UserContext = {
  usuarioId: 'u-1',
  email: 'ana@example.com',
  perfiles: [2],
  requestId: 'req-1',
};

/** `Database` de prueba: el motor de reflexión no consulta la BD. */
const fakeDb = (): Database => ({}) as unknown as Database;

const descriptor = (metodo: string): ActionDescriptor => ({
  subsistema: 'Fixture',
  clase: 'Ejemplo',
  metodo,
});

describe('security/Security (motor)', () => {
  it('AC-001: refreshBo registra <Subsistema>_<Clase> en PascalCase y excluye auxiliares', () => {
    const security = createSecurity({ db: fakeDb(), boRoot: FIXTURE_BO });
    security.refreshBo();
    const keys = [...security.boMap.keys()];
    expect(keys).toContain('Fixture_Ejemplo');
    expect(keys).not.toContain('Fixture_loader');
    expect(keys).not.toContain('Fixture_auxiliar');
    for (const key of keys) expect(key).toMatch(/^[A-Za-z0-9]+_[A-Z][A-Za-z0-9]*$/);
  });

  it('AC-001: refreshBo registra los BO reales de src/bo (Trips_Contexto)', () => {
    const security = createSecurity({ db: fakeDb() });
    security.refreshBo();
    expect([...security.boMap.keys()]).toContain('Trips_Contexto');
  });

  it('AC-002: executeMethod rechaza constructor y métodos no propios del prototipo', async () => {
    const security = createSecurity({ db: fakeDb(), boRoot: FIXTURE_BO });
    security.refreshBo();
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
    const security = createSecurity({ db: fakeDb(), boRoot: FIXTURE_BO });
    security.refreshBo();
    await expect(
      security.executeMethod({ ...descriptor('eco'), subsistema: 'Bad-Name' }, {}, userContext),
    ).rejects.toBeInstanceOf(ErrorNegocio);
    await expect(
      security.executeMethod({ ...descriptor('eco'), clase: 'Nada' }, {}, userContext),
    ).rejects.toBeInstanceOf(ErrorNegocio);
  });

  it('AC-002: executeMethod instancia new Clase(db, userContext) y ejecuta el método', async () => {
    const security = createSecurity({ db: fakeDb(), boRoot: FIXTURE_BO });
    security.refreshBo();
    const data = await security.executeMethod(descriptor('eco'), { hola: 1 }, userContext);
    expect(data).toEqual({ params: { hola: 1 }, requestId: 'req-1' });
    expect(security.claseCache.has('Fixture_Ejemplo')).toBe(true);
  });

  it('AC-002/AC-015: propaga el ErrorNegocio que lanza el BO', async () => {
    const security = createSecurity({ db: fakeDb(), boRoot: FIXTURE_BO });
    security.refreshBo();
    await expect(
      security.executeMethod(descriptor('falla'), {}, userContext),
    ).rejects.toMatchObject({ code: 'BAD_REQUEST' });
  });

  it('FR-004: el motor solo expone reflexión (sin RBAC local)', () => {
    const security = createSecurity({ db: fakeDb(), boRoot: FIXTURE_BO });
    const api = security as unknown as Record<string, unknown>;
    for (const retirado of [
      'loadCaches',
      'resolveAction',
      'isAllowed',
      'actionMap',
      'permissionMethodMap',
    ]) {
      expect(api[retirado]).toBeUndefined();
    }
    expect(Object.keys(api).sort()).toEqual(['boMap', 'claseCache', 'executeMethod', 'refreshBo']);
  });
});

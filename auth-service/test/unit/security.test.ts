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

/** `Database` de prueba: el motor de reflexión no consulta la BD (005). */
const fakeDb = (): Database => ({}) as unknown as Database;

const descriptor = (metodo: string): ActionDescriptor => ({
  subsistema: 'Fixture',
  clase: 'Ejemplo',
  metodo,
});

describe('security/Security (motor)', () => {
  it('AC-001: refreshBo registra <Subsistema>_<Clase> en PascalCase y excluye auxiliares', () => {
    const security = createSecurity({ db: fakeDb() });
    security.refreshBo();
    const keys = [...security.boMap.keys()];
    expect(keys).toEqual(
      expect.arrayContaining([
        'Session_Usuario',
        'Session_Sesion',
        'Security_Perfil',
        'Security_Asignacion',
        'Security_Catalogo',
      ]),
    );
    expect(keys).not.toContain('Session_loader');
    expect(keys).not.toContain('Session_lockout');
    expect(keys).not.toContain('Session_queries');
    expect(keys).not.toContain('Security_loader');
    expect(keys).not.toContain('Security_rbac-policy');
    expect(keys).not.toContain('Security_queries');
    for (const key of keys) expect(key).toMatch(/^[A-Za-z0-9]+_[A-Z][A-Za-z0-9]*$/);
  });

  it('AC-002: executeMethod rechaza constructor y métodos no propios del prototipo', async () => {
    const security = createSecurity({ db: fakeDb(), boRoot: FIXTURE_BO });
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

  it('AC-002/AC-013: propaga el ErrorNegocio que lanza el BO', async () => {
    const security = createSecurity({ db: fakeDb(), boRoot: FIXTURE_BO });
    security.refreshBo();
    await expect(
      security.executeMethod(descriptor('falla'), {}, userContext),
    ).rejects.toMatchObject({
      code: 'BAD_REQUEST',
    });
  });

  it('AC-010: el motor ya no expone RBAC local (solo reflexión)', () => {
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

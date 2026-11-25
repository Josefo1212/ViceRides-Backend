import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { Database } from '../../src/database/Database.js';
import type { UserContext } from '../../src/lib/context.js';
import { createSecurity, type ActionDescriptor } from '../../src/security/Security.js';

const FIXTURE_BO = fileURLToPath(new URL('./fixtures/bo', import.meta.url));
const userContext: UserContext = {
  usuarioId: 'u-1',
  email: 'ana@example.com',
  perfiles: [2],
  requestId: 'req-1',
};

/** El motor no consulta la BD: solo la inyecta al constructor del BO. */
const fakeDb = (): Database => ({ marcador: 'db' }) as unknown as Database;

const descriptor = (clase: string, metodo: string): ActionDescriptor => ({
  subsistema: 'Fixture',
  clase,
  metodo,
});

const security = () => createSecurity({ db: fakeDb(), boRoot: FIXTURE_BO });

describe('motor de reflexión local (T-010 / FR-008 / AC-010 / AC-011)', () => {
  it('registra <Subsistema>_<Clase> en PascalCase y excluye auxiliares', () => {
    const motor = security();
    motor.refreshBo();

    const keys = [...motor.boMap.keys()];
    expect(keys).toContain('Fixture_Ejemplo');
    expect(keys).toContain('Fixture_Flecha');
    expect(keys).not.toContain('Fixture_loader');
    for (const key of keys) expect(key).toMatch(/^[A-Za-z0-9]+_[A-Z][A-Za-z0-9]*$/);
  });

  it('rechaza nombres inválidos antes de importar', async () => {
    const motor = security();
    motor.refreshBo();

    // La clase no existe: si se intentara importar antes de validar, el error
    // sería ENOENT. Debe ser un ErrorNegocio con el mensaje de validación.
    await expect(
      motor.executeMethod(
        { ...descriptor('Inexistente', 'eco'), subsistema: 'Bad-Name' },
        {},
        userContext,
      ),
    ).rejects.toMatchObject({
      code: 'INTERNAL_ERROR',
      message: expect.stringContaining('Nombre inválido'),
    });
    await expect(
      motor.executeMethod(
        { ...descriptor('Inexistente', 'eco'), clase: 'Bad/Class' },
        {},
        userContext,
      ),
    ).rejects.toMatchObject({
      code: 'INTERNAL_ERROR',
      message: expect.stringContaining('Nombre inválido'),
    });
    await expect(
      motor.executeMethod(descriptor('Inexistente', 'bad-method'), {}, userContext),
    ).rejects.toMatchObject({
      code: 'INTERNAL_ERROR',
      message: expect.stringContaining('Nombre inválido'),
    });
  });

  it('bloquea constructor antes de importar', async () => {
    const motor = security();
    motor.refreshBo();

    await expect(
      motor.executeMethod(descriptor('Inexistente', 'constructor'), {}, userContext),
    ).rejects.toMatchObject({
      code: 'INTERNAL_ERROR',
      message: expect.stringContaining('No se puede ejecutar el constructor'),
    });
  });

  it('exige método propio del prototipo: rechaza toString y métodos flecha', async () => {
    const motor = security();
    motor.refreshBo();

    await expect(
      motor.executeMethod(descriptor('Ejemplo', 'toString'), {}, userContext),
    ).rejects.toMatchObject({
      code: 'INTERNAL_ERROR',
      message: expect.stringContaining('Método no propio del prototipo'),
    });
    await expect(
      motor.executeMethod(descriptor('Flecha', 'eco'), {}, userContext),
    ).rejects.toMatchObject({
      code: 'INTERNAL_ERROR',
      message: expect.stringContaining('Método no propio del prototipo'),
    });
  });

  it('resuelve el descriptor del caché e instancia new Clase(db, userContext)', async () => {
    const motor = security();
    motor.refreshBo();

    const data = await motor.executeMethod(descriptor('Ejemplo', 'eco'), { hola: 1 }, userContext);

    expect(data).toEqual({ params: { hola: 1 }, requestId: 'req-1', tieneDb: true });
    expect(motor.claseCache.has('Fixture_Ejemplo')).toBe(true);
  });

  it('propaga los errores del BO sin envolverlos', async () => {
    const motor = security();
    motor.refreshBo();

    await expect(
      motor.executeMethod(descriptor('Ejemplo', 'falla'), {}, userContext),
    ).rejects.toThrow('falla controlada del fixture');
  });

  it('no contiene RBAC local ni expone request/reply', () => {
    const motor = security() as unknown as Record<string, unknown>;

    for (const retirado of [
      'loadCaches',
      'resolveAction',
      'isAllowed',
      'actionMap',
      'permissionMethodMap',
      'request',
      'reply',
    ]) {
      expect(motor[retirado]).toBeUndefined();
    }
    expect(Object.keys(motor).sort()).toEqual([
      'boMap',
      'claseCache',
      'executeMethod',
      'refreshBo',
    ]);
  });
});

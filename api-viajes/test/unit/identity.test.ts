import { afterEach, describe, expect, it } from 'vitest';
import { ErrorNegocio } from '../../src/errors/ErrorNegocio.js';
import { requireIdentity, setIdentityPort, type IdentityPort } from '../../src/lib/identity.js';

/** Puerto falso mínimo: la prueba solo ejercita el registro global (NFR-002). */
const fakePort: IdentityPort = {
  getUserContext: async () => undefined,
  getPersonasContext: async () => [],
};

/**
 * FR-006/NFR-002: el puerto de identidad es proceso-global (patrón
 * `lib/invalidation.ts`): `app.ts` lo cablea y los BO lo consumen vía
 * `requireIdentity()` sin importar `grpc/` (Art. 5.2).
 */
describe('lib/identity', () => {
  afterEach(() => {
    setIdentityPort(undefined);
  });

  it('NFR-002: requireIdentity lanza INTERNAL_ERROR sin puerto cableado', () => {
    setIdentityPort(undefined);
    expect(() => requireIdentity()).toThrowError(ErrorNegocio);
    try {
      requireIdentity();
      expect.unreachable('debió lanzar');
    } catch (error) {
      expect(error).toBeInstanceOf(ErrorNegocio);
      expect((error as ErrorNegocio).code).toBe('INTERNAL_ERROR');
      expect((error as ErrorNegocio).status).toBe(500);
    }
  });

  it('NFR-002: requireIdentity devuelve el puerto tras setIdentityPort', () => {
    setIdentityPort(fakePort);
    expect(requireIdentity()).toBe(fakePort);
  });

  it('NFR-002: setIdentityPort(undefined) limpia el puerto', () => {
    setIdentityPort(fakePort);
    setIdentityPort(undefined);
    expect(() => requireIdentity()).toThrowError(ErrorNegocio);
  });
});

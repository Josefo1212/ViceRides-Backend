import { describe, expect, it } from 'vitest';
import { Contexto } from '../../src/bo/Delivery/Contexto.js';
import type { Database } from '../../src/database/Database.js';
import type { UserContext } from '../../src/lib/context.js';
import { createSecurity } from '../../src/security/Security.js';

const userContext: UserContext = {
  usuarioId: 'u-1',
  email: 'ana@example.com',
  perfiles: [2, 3],
  requestId: 'req-1',
};

/** El BO no consulta MongoDB: cualquier acceso al driver haría fallar la prueba. */
const db = {
  collection: () => {
    throw new Error('el BO de contexto no debe consultar MongoDB');
  },
  db: () => {
    throw new Error('el BO de contexto no debe consultar MongoDB');
  },
} as unknown as Database;

describe('bo/Delivery/Contexto (T-011 / FR-010 / AC-010 / AC-011)', () => {
  it('miContexto es método propio del prototipo (reflexión permitida)', () => {
    expect(Object.prototype.hasOwnProperty.call(Contexto.prototype, 'miContexto')).toBe(true);
  });

  it('devuelve userId, perfiles y requestId desde el UserContext, sin token ni email', async () => {
    const contexto = new Contexto(db, userContext);
    const data = await contexto.miContexto({});

    expect(data).toEqual({ userId: 'u-1', perfiles: [2, 3], requestId: 'req-1' });
    const serialized = JSON.stringify(data);
    expect(serialized).not.toContain('token');
    expect(serialized).not.toContain('ana@example.com');
  });

  it('el motor registra Delivery_Contexto y ejecuta miContexto', async () => {
    const motor = createSecurity({ db });
    motor.refreshBo();
    expect([...motor.boMap.keys()]).toContain('Delivery_Contexto');

    const data = await motor.executeMethod(
      { subsistema: 'Delivery', clase: 'Contexto', metodo: 'miContexto' },
      {},
      userContext,
    );

    expect(data).toEqual({ userId: 'u-1', perfiles: [2, 3], requestId: 'req-1' });
  });
});

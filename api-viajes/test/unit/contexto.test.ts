import { describe, expect, it } from 'vitest';
import { Contexto } from '../../src/bo/Trips/Contexto.js';
import type { Database } from '../../src/database/Database.js';
import type { UserContext } from '../../src/lib/context.js';

const userContext: UserContext = {
  usuarioId: 'u-1',
  email: 'ana@example.com',
  perfiles: [2, 3],
  requestId: 'req-1',
};

describe('bo/Trips/Contexto', () => {
  it('AC-012: miContexto devuelve el contexto de sesión sin token', async () => {
    const contexto = new Contexto({} as unknown as Database, userContext);
    const data = await contexto.miContexto();
    expect(data).toEqual({ userId: 'u-1', email: 'ana@example.com', profiles: [2, 3] });
    expect(JSON.stringify(data)).not.toContain('token');
  });
});

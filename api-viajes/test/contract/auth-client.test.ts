import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createAuthClient, type AuthClient } from '../../src/grpc/AuthClient.js';
import { startAuthDouble, type AuthDouble } from '../support/auth.js';

const USER_ID = '11111111-1111-1111-1111-111111111111';
const PERSONA_ID = '22222222-2222-2222-2222-222222222222';

let double: AuthDouble;
let client: AuthClient;

/**
 * Contrato de `AuthClient` contra un servidor gRPC **real** que implementa el
 * **mismo** `auth.proto` (NFR-004, AC-019). No toca la BD ni depende de
 * `auth-service` real.
 */
describe('grpc/contract: AuthClient contra el doble sobre el mismo auth.proto', () => {
  beforeAll(async () => {
    double = await startAuthDouble({
      users: new Map([
        [
          USER_ID,
          {
            email: 'ana@example.com',
            personaId: PERSONA_ID,
            fullName: 'Ana Pérez',
            profiles: [{ id: 1, name: 'Pasajero' }],
          },
        ],
      ]),
    });
    client = createAuthClient({ address: double.address, timeoutMs: 2_000 });
  });

  afterAll(async () => {
    client.close();
    await double.stop();
  });

  it('AC-019: GetJwks devuelve el JWKS con la clave de firma', async () => {
    const { jwksJson } = await client.getJwks();
    const jwks = JSON.parse(jwksJson) as { keys: { kid: string; alg: string; use: string }[] };
    expect(jwks.keys).toHaveLength(1);
    expect(jwks.keys[0]).toMatchObject({ kid: 'test-1', alg: 'EdDSA', use: 'sig' });
  });

  it('AC-019: GetUserContext devuelve el contexto del usuario existente', async () => {
    const response = await client.getUserContext({ userId: USER_ID });
    expect(response).toMatchObject({
      found: true,
      userId: USER_ID,
      email: 'ana@example.com',
      personaId: PERSONA_ID,
      fullName: 'Ana Pérez',
      active: true,
      profiles: [{ id: 1, name: 'Pasajero' }],
    });
  });

  it('AC-019: GetUserContext de un usuario inexistente devuelve found = false', async () => {
    const response = await client.getUserContext({ userId: 'no-existe' });
    expect(response).toMatchObject({ found: false, userId: 'no-existe', profiles: [] });
  });

  it('AC-019: GetPersonasContext resuelve el lote (ausentes con found = false)', async () => {
    const response = await client.getPersonasContext({ personaIds: [PERSONA_ID, 'no-existe'] });
    expect(response.personas).toEqual([
      {
        found: true,
        personaId: PERSONA_ID,
        userId: USER_ID,
        email: 'ana@example.com',
        fullName: 'Ana Pérez',
        active: true,
        ciudadId: 1,
      },
      {
        found: false,
        personaId: 'no-existe',
        userId: '',
        email: '',
        fullName: '',
        active: false,
        ciudadId: 0,
      },
    ]);
  });

  it('AC-019: el cliente solo expone lectura (getJwks, getUserContext, getPersonasContext y close)', () => {
    expect(Object.keys(client).sort()).toEqual([
      'close',
      'getJwks',
      'getPersonasContext',
      'getUserContext',
    ]);
  });
});

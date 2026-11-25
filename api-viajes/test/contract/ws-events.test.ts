import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../../src/app.js';
import { loadConfig } from '../../src/config/env.js';
import type { Database } from '../../src/database/Database.js';
import type { AuthClient } from '../../src/grpc/AuthClient.js';
import { Reason } from '../../src/grpc/proto.js';
import { emitTripEvent, type TripEvent } from '../../src/lib/events.js';
import { createLogger } from '../../src/lib/logger.js';
import { createJwtVerifier, type JwtVerifier } from '../../src/services/JwtVerifier.js';
import { startAuthDouble, type AuthDouble } from '../support/auth.js';
import { createFakeCacheClient, type FakeCacheClient } from '../support/cache.js';

const PASAJERO = '22222222-2222-4222-8222-222222222222';
const OTRO_PASAJERO = '33333333-3333-4333-8333-333333333333';
const CONDUCTOR_USUARIO = '11111111-1111-4111-8111-111111111111';
const PERSONA_PASAJERO = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const PERSONA_CONDUCTOR = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const CONDUCTOR_ID = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const TRIP_ID = '44444444-4444-4444-8444-444444444444';
const FECHA = '2026-11-21T12:00:00.000Z';

const tripItem = (pasajeroUsuarioId: string, driverId: string | null) => ({
  id: TRIP_ID,
  passengerUserId: pasajeroUsuarioId,
  driverId,
  originZoneId: 3,
  originZone: 'Bella Vista',
  destinationZoneId: 7,
  destinationZone: 'Sambil',
  category: 'STANDARD' as const,
  currency: 'USD' as const,
  distanceKm: 8.5,
  baseFare: 7.53,
  demandMultiplier: 1.0,
  totalAmount: 7.53,
  status: 'REQUESTED' as const,
  cancelledBy: null,
  rating: null,
  requestedAt: FECHA,
  assignedAt: driverId === null ? null : FECHA,
  startedAt: null,
  finishedAt: null,
  cancelledAt: null,
  createdAt: FECHA,
  updatedAt: FECHA,
});

describe('WS /ws/viajes (T-012)', () => {
  let authDouble: AuthDouble;
  let cache: FakeCacheClient;
  let jwtVerifier: JwtVerifier;
  let app: ReturnType<typeof buildApp>;
  let url: string;
  let tokens: { pasajero: string; otro: string; conductor: string };
  const abiertos: WebSocket[] = [];

  const logger = () => createLogger({ level: 'silent', serviceName: 'api-viajes-test' });

  const db = {
    query: async (sql: string, params: unknown[] = []) => {
      if (sql.includes('WHERE persona_id = $1::uuid')) {
        return { rows: params[0] === PERSONA_CONDUCTOR ? [{ id: CONDUCTOR_ID }] : [], rowCount: 0 };
      }
      return { rows: [], rowCount: 0 };
    },
  } as unknown as Database;

  const cierres = new WeakMap<WebSocket, Promise<number>>();

  const conectar = async (token: string): Promise<WebSocket> => {
    const cliente = new WebSocket(url, ['bearer', token]);
    abiertos.push(cliente);
    cierres.set(
      cliente,
      new Promise((resolve) => {
        cliente.addEventListener('close', (evento) => resolve(evento.code), { once: true });
      }),
    );
    await new Promise<void>((resolve, reject) => {
      cliente.addEventListener('open', () => resolve(), { once: true });
      cliente.addEventListener('error', () => reject(new Error('upgrade rechazado')), {
        once: true,
      });
    });
    return cliente;
  };

  /** El handshake abre antes de que termine la autenticación asíncrona. */
  const esperar = async (condicion: () => boolean, timeoutMs = 2000): Promise<void> => {
    const inicio = Date.now();
    while (!condicion()) {
      if (Date.now() - inicio > timeoutMs) throw new Error('timeout esperando el WS');
      await new Promise<void>((resolve) => setTimeout(resolve, 5));
    }
  };

  const mensajes = (cliente: WebSocket): TripEvent[] => {
    const recibidos: TripEvent[] = [];
    cliente.addEventListener('message', (evento) => {
      recibidos.push(JSON.parse(String(evento.data)) as TripEvent);
    });
    return recibidos;
  };

  const esperarCierre = (cliente: WebSocket): Promise<number> => {
    const cierre = cierres.get(cliente);
    if (cierre === undefined) throw new Error('Cliente no conectado con esta ayuda');
    return cierre;
  };

  beforeAll(async () => {
    authDouble = await startAuthDouble({
      users: new Map([
        [PASAJERO, { email: 'ana@example.com', personaId: PERSONA_PASAJERO }],
        [
          OTRO_PASAJERO,
          { email: 'luis@example.com', personaId: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee' },
        ],
        [CONDUCTOR_USUARIO, { email: 'juan@example.com', personaId: PERSONA_CONDUCTOR }],
      ]),
    });
    tokens = {
      pasajero: await authDouble.signAccess({ sub: PASAJERO, email: 'ana@example.com' }),
      otro: await authDouble.signAccess({ sub: OTRO_PASAJERO, email: 'luis@example.com' }),
      conductor: await authDouble.signAccess({ sub: CONDUCTOR_USUARIO, email: 'juan@example.com' }),
    };
  });

  beforeEach(async () => {
    cache = createFakeCacheClient();
    const auth: AuthClient = {
      getJwks: async () => ({ jwksJson: authDouble.jwksJson }),
      getUserContext: async ({ userId }) => ({
        found: true,
        userId,
        email: 'usuario@example.com',
        fullName: 'Usuario de prueba',
        personaId: userId === CONDUCTOR_USUARIO ? PERSONA_CONDUCTOR : PERSONA_PASAJERO,
        ciudadId: 7,
        ciudad: 'Caracas',
        entidadFederal: 'Miranda',
        active: true,
        profiles: [],
      }),
      getPersonasContext: async ({ personaIds }) => ({
        personas: personaIds.map((personaId) => ({
          found: true,
          personaId,
          userId: '',
          email: '',
          fullName: '',
          active: true,
          ciudadId: 7,
        })),
      }),
      close: () => undefined,
    };
    jwtVerifier = createJwtVerifier({
      auth,
      alg: 'EdDSA',
      issuer: authDouble.issuer,
      audience: authDouble.audience,
    });
    await jwtVerifier.load();
    app = buildApp({ config: loadConfig(), db, logger: logger(), cache, auth, jwtVerifier });
    const address = await app.listen({ host: '127.0.0.1', port: 0 });
    url = address.replace('http://', 'ws://') + '/ws/viajes';
  });

  afterEach(async () => {
    for (const cliente of abiertos.splice(0)) {
      if (cliente.readyState === 1) cliente.close();
    }
    await app.close();
  });

  afterAll(async () => {
    await authDouble.stop();
  });

  it('AC-014: el pasajero recibe solo los eventos de sus viajes, con envelope completo', async () => {
    const cliente = await conectar(tokens.pasajero);
    const recibidos = mensajes(cliente);
    await esperar(() => cache.resolveCalls.length === 1);

    emitTripEvent({
      event: 'trip.requested',
      tripId: TRIP_ID,
      data: tripItem(PASAJERO, null),
      requestId: 'req-ws-1',
    });

    await esperar(() => recibidos.length === 1);
    expect(recibidos).toHaveLength(1);
    expect(recibidos[0]).toMatchObject({
      event: 'trip.requested',
      tripId: TRIP_ID,
      requestId: 'req-ws-1',
      data: { id: TRIP_ID, passengerUserId: PASAJERO },
    });
    expect(typeof recibidos[0]?.at).toBe('string');
  });

  it('AC-014: otro pasajero no recibe el evento (aislamiento por sala)', async () => {
    const propio = await conectar(tokens.pasajero);
    const ajeno = await conectar(tokens.otro);
    const recibidosPropio = mensajes(propio);
    const recibidosAjeno = mensajes(ajeno);
    await esperar(() => cache.resolveCalls.length === 2);

    emitTripEvent({
      event: 'trip.assigned',
      tripId: TRIP_ID,
      data: tripItem(PASAJERO, CONDUCTOR_ID),
      requestId: 'req-ws-2',
    });

    await esperar(() => recibidosPropio.length === 1);
    expect(recibidosPropio).toHaveLength(1);
    expect(recibidosAjeno).toHaveLength(0);
  });

  it('AC-015: el conductor recibe trip.assigned en su sala driver:<id>', async () => {
    const conductor = await conectar(tokens.conductor);
    const recibidos = mensajes(conductor);
    await esperar(() => cache.resolveCalls.length === 1);

    emitTripEvent({
      event: 'trip.assigned',
      tripId: TRIP_ID,
      data: tripItem(PASAJERO, CONDUCTOR_ID),
      requestId: 'req-ws-3',
    });

    await esperar(() => recibidos.length === 1);
    expect(recibidos).toHaveLength(1);
    expect(recibidos[0]?.event).toBe('trip.assigned');
    expect(recibidos[0]?.data.driverId).toBe(CONDUCTOR_ID);
  });

  it('AC-016: JWT inválido → cierre 1008 sin recibir eventos', async () => {
    const cliente = await conectar('token-invalido');
    expect(await esperarCierre(cliente)).toBe(1008);
    const recibidos = mensajes(cliente);

    emitTripEvent({
      event: 'trip.requested',
      tripId: TRIP_ID,
      data: tripItem(PASAJERO, null),
      requestId: 'req-ws-4',
    });
    expect(recibidos).toHaveLength(0);
  });

  it('AC-016: JWT revocado en cache-service → cierre 1008', async () => {
    cache.setResolve({
      allowed: false,
      subsistema: '',
      clase: '',
      metodo: '',
      reason: Reason.REVOKED,
    });
    const cliente = await conectar(tokens.pasajero);
    expect(await esperarCierre(cliente)).toBe(1008);
    expect(cache.resolveCalls[0]).toMatchObject({
      userId: PASAJERO,
      action: 'GET_MY_CONTEXT',
    });
  });

  it('AC-016: la comprobación de revocación no crea una action nueva', async () => {
    await conectar(tokens.pasajero);
    await esperar(() => cache.resolveCalls.length === 1);
    expect(cache.resolveCalls).toHaveLength(1);
    expect(cache.resolveCalls[0]?.action).toBe('GET_MY_CONTEXT');
  });
});

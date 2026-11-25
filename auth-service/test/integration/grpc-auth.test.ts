import { randomUUID } from 'node:crypto';
import * as grpc from '@grpc/grpc-js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../../src/app.js';
import type { Usuario } from '../../src/bo/Session/Usuario.js';
import { loadConfig } from '../../src/config/env.js';
import { Database } from '../../src/database/Database.js';
import {
  loadAuthProto,
  type GetPersonasContextResponse,
  type GetUserContextResponse,
} from '../../src/grpc/authProto.js';
import { createGrpcServer } from '../../src/grpc/server.js';
import { createLogger } from '../../src/lib/logger.js';
import type { JwtService } from '../../src/services/JwtService.js';
import { createFakeCacheClient, type FakeCacheClient } from '../support/cache.js';
import { provisionFixtures, type AuthFixtures } from './support/auth-fixtures.js';

// Puerto fijo e inusual para el servidor gRPC de la prueba (igual que la
// integración de cache-service); `GRPC_PORT=0` no es válido en la config.
const GRPC_PORT = 50_998;

type UnaryCallback = (error: grpc.ServiceError | null, response?: unknown) => void;
type UnaryMethod = (
  request: unknown,
  metadata: grpc.Metadata,
  callback: UnaryCallback,
) => grpc.ClientUnaryCall;

/**
 * Integración de `GetUserContext` contra la BD de desarrollo (Neon), sin
 * contenedores (ADR-0001). Valida la query `ObtenerContextoUsuario` real sobre
 * un usuario registrado por el flujo HTTP; limpia en `afterAll`.
 */
describe('grpc/GetUserContext (integración contra Neon)', () => {
  let db: Database;
  let app: ReturnType<typeof buildApp>;
  let fixtures: AuthFixtures;
  let cache: FakeCacheClient;
  let client: grpc.Client;
  const emails: string[] = [];

  /** Invoca un RPC unario del cliente real y promete el resultado. */
  const call = <Res>(method: string, request: unknown): Promise<Res> =>
    new Promise<Res>((resolve, reject) => {
      const fn = (client as unknown as Record<string, UnaryMethod | undefined>)[method];
      if (fn === undefined) {
        reject(new Error(`método gRPC desconocido: ${method}`));
        return;
      }
      fn.call(client, request, new grpc.Metadata(), (error, response) => {
        if (error !== null) {
          reject(error);
          return;
        }
        resolve(response as Res);
      });
    });

  beforeAll(async () => {
    process.env.ARGON2_MEMORY_KIB = '1024';
    process.env.ARGON2_TIME_COST = '1';
    process.env.ARGON2_PARALLELISM = '1';
    process.env.GRPC_PORT = String(GRPC_PORT);

    const config = loadConfig();
    db = new Database(config);
    cache = createFakeCacheClient();
    app = buildApp({
      config,
      db,
      logger: createLogger({ level: 'silent', serviceName: 'auth-test' }),
      cache,
    });
    fixtures = await provisionFixtures(db);

    const port = await app.grpcServer.start();
    const ClientCtor = grpc.makeGenericClientConstructor(
      loadAuthProto().serviceDefinition,
      'AuthService',
    );
    client = new ClientCtor(`127.0.0.1:${port}`, grpc.credentials.createInsecure());
    await new Promise<void>((resolve, reject) => {
      client.waitForReady(Date.now() + 5_000, (error) => (error ? reject(error) : resolve()));
    });
  });

  afterAll(async () => {
    client.close();
    await app.grpcServer.stop();
    await app.close();
    await fixtures.cleanup(emails);
    await db.close();
  });

  /** Registra un usuario por el flujo HTTP real y devuelve su id, email y persona. */
  const registrar = async (): Promise<{ userId: string; email: string; personaId: string }> => {
    const email = `grpc-${randomUUID()}@example.com`;
    emails.push(email);
    const response = await app.inject({
      method: 'POST',
      url: '/register',
      payload: {
        idCard: `V${randomUUID().slice(0, 8)}`,
        firstName: 'Ana',
        lastName: 'Pérez',
        email,
        phone: '+584121234567',
        cityId: fixtures.ciudadId,
        username: `grpc${randomUUID().slice(0, 8)}`,
        password: 'Secreta123',
      },
    });
    expect(response.statusCode).toBe(201);
    const userId = response.json().data.userId as string;
    const persona = await db.query<{ persona_id: string }>(
      'SELECT persona_id FROM usuario WHERE id = $1',
      [userId],
    );
    return { userId, email, personaId: persona.rows[0]!.persona_id };
  };

  it('AC-003: devuelve el contexto real del usuario (email, ciudad, perfiles y persona)', async () => {
    const { userId, email, personaId } = await registrar();

    const geografia = await db.query<{ ciudad: string; entidad_federal: string }>(
      `SELECT c.nombre AS ciudad, ef.nombre AS entidad_federal
       FROM ciudad c JOIN entidad_federal ef ON ef.id = c.entidad_federal_id
       WHERE c.id = $1`,
      [fixtures.ciudadId],
    );

    const response = await call<GetUserContextResponse>('GetUserContext', { userId });
    expect(response).toMatchObject({
      found: true,
      userId,
      email,
      ciudadId: fixtures.ciudadId,
      ciudad: geografia.rows[0]?.ciudad,
      entidadFederal: geografia.rows[0]?.entidad_federal,
      active: true,
      personaId,
      fullName: 'Ana Pérez',
    });
    expect(response.profiles.map((perfil) => perfil.name)).toContain('Pasajero');
  });

  it('AC-019: GetPersonasContext resuelve un lote real e informa los ausentes', async () => {
    const uno = await registrar();
    const dos = await registrar();
    const ausente = randomUUID();

    const response = await call<GetPersonasContextResponse>('GetPersonasContext', {
      personaIds: [uno.personaId, dos.personaId, ausente],
    });

    expect(response.personas).toHaveLength(3);
    const porId = new Map(response.personas.map((persona) => [persona.personaId, persona]));
    expect(porId.get(uno.personaId)).toMatchObject({
      found: true,
      userId: uno.userId,
      email: uno.email,
      fullName: 'Ana Pérez',
      active: true,
      ciudadId: fixtures.ciudadId,
    });
    expect(porId.get(dos.personaId)).toMatchObject({
      found: true,
      userId: dos.userId,
      email: dos.email,
      fullName: 'Ana Pérez',
      active: true,
      ciudadId: fixtures.ciudadId,
    });
    expect(porId.get(ausente)).toMatchObject({
      found: false,
      userId: '',
      email: '',
      fullName: '',
      active: false,
      ciudadId: 0,
    });
  });

  it('AC-004: un userId inexistente → found=false (sin error de transporte)', async () => {
    const response = await call<GetUserContextResponse>('GetUserContext', {
      userId: randomUUID(),
    });
    expect(response).toMatchObject({ found: false, profiles: [] });
  });

  it('AC-008: start()/stop() deja el puerto libre', async () => {
    const jwtDoble = {} as unknown as JwtService;
    const usuarioDoble = { obtenerContexto: async () => undefined } as unknown as Usuario;
    const logger = createLogger({ level: 'silent', serviceName: 'auth-test' });

    const primero = createGrpcServer({
      host: '127.0.0.1',
      port: 0,
      jwt: jwtDoble,
      usuario: usuarioDoble,
      logger,
      enableReflection: false,
    });
    const puerto = await primero.start();
    await primero.stop();

    // El mismo puerto vuelve a enlazarse sin problema: quedó libre.
    const segundo = createGrpcServer({
      host: '127.0.0.1',
      port: puerto,
      jwt: jwtDoble,
      usuario: usuarioDoble,
      logger,
      enableReflection: false,
    });
    const puertoReutilizado = await segundo.start();
    expect(puertoReutilizado).toBe(puerto);
    await segundo.stop();
  });
});

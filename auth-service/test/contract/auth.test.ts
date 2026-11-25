import { generateKeyPairSync } from 'node:crypto';
import * as grpc from '@grpc/grpc-js';
import { pino, type Logger } from 'pino';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ContextoUsuario, PersonaContexto, Usuario } from '../../src/bo/Session/Usuario.js';
import {
  loadAuthProto,
  type GetJwksResponse,
  type GetPersonasContextResponse,
  type GetUserContextResponse,
} from '../../src/grpc/authProto.js';
import { createGrpcServer, type GrpcServer } from '../../src/grpc/server.js';
import { createJwtService } from '../../src/services/JwtService.js';

// Par Ed25519 efímero para las pruebas (el real vive en `.env`, gitignored).
const { privateKey, publicKey } = generateKeyPairSync('ed25519');
const jwt = createJwtService({
  alg: 'EdDSA',
  kid: 'test-1',
  issuer: 'viceRides-auth',
  audience: 'viceRides',
  privateKeyPem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
  publicKeyPem: publicKey.export({ type: 'spki', format: 'pem' }).toString(),
  accessTtlSeconds: 900,
});

const CONTEXTO: ContextoUsuario = {
  userId: 'usuario-1',
  email: 'ana@example.com',
  ciudadId: 7,
  ciudad: 'Caracas',
  entidadFederal: 'Distrito Capital',
  active: true,
  personaId: 'persona-1',
  fullName: 'Ana Pérez',
  perfiles: [
    { id: 3, name: 'Pasajero' },
    { id: 4, name: 'Conductor' },
  ],
};

/** Doble del BO `Session.Usuario`: en memoria; `fallar` simula una caída. */
let fallar = false;
const usuarioDoble = {
  obtenerContexto: async (userId: string): Promise<ContextoUsuario | undefined> => {
    if (fallar) throw new Error('Neon caído');
    return userId === CONTEXTO.userId ? CONTEXTO : undefined;
  },
  obtenerContextos: async (personaIds: string[]): Promise<PersonaContexto[]> => {
    if (fallar) throw new Error('Neon caído');
    return personaIds.map((personaId) =>
      personaId === CONTEXTO.personaId
        ? {
            found: true,
            personaId,
            userId: CONTEXTO.userId,
            email: CONTEXTO.email,
            fullName: CONTEXTO.fullName,
            active: true,
            ciudadId: CONTEXTO.ciudadId,
          }
        : {
            found: false,
            personaId,
            userId: '',
            email: '',
            fullName: '',
            active: false,
            ciudadId: 0,
          },
    );
  },
} as unknown as Usuario;

/** Logger que captura las líneas emitidas (para comprobar que no filtra material). */
const logs: string[] = [];
const logger: Logger = pino({ level: 'trace' }, { write: (line: string) => void logs.push(line) });

type UnaryCallback = (error: grpc.ServiceError | null, response?: unknown) => void;
type UnaryMethod = (
  request: unknown,
  metadata: grpc.Metadata,
  callback: UnaryCallback,
) => grpc.ClientUnaryCall;

let server: GrpcServer;
let client: grpc.Client;

/** Invoca un RPC unario del cliente real y promete el resultado. */
const call = <Res>(method: string, request: unknown): Promise<Res> =>
  new Promise<Res>((resolve, reject) => {
    const fn = (client as unknown as Record<string, UnaryMethod | undefined>)[method];
    if (fn === undefined) {
      reject(new Error(`método gRPC desconocido: ${method}`));
      return;
    }
    // Los métodos generados usan `this`: hay que invocarlos sobre el cliente.
    fn.call(client, request, new grpc.Metadata(), (error, response) => {
      if (error !== null) {
        reject(error);
        return;
      }
      resolve(response as Res);
    });
  });

/** Invoca un RPC y devuelve el error gRPC (falla la prueba si no hubo error). */
const callError = async (method: string, request: unknown): Promise<grpc.ServiceError> => {
  try {
    await call(method, request);
  } catch (error) {
    return error as grpc.ServiceError;
  }
  throw new Error(`se esperaba un error de ${method}`);
};

describe('grpc/contract (servidor y cliente sobre el mismo auth.proto)', () => {
  beforeAll(async () => {
    server = createGrpcServer({
      host: '127.0.0.1',
      port: 0,
      jwt,
      usuario: usuarioDoble,
      logger,
      enableReflection: true,
    });

    const port = await server.start();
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
    await server.stop();
  });

  it('AC-002/AC-003: GetUserContext devuelve el contexto de un usuario existente', async () => {
    const response = await call<GetUserContextResponse>('GetUserContext', {
      userId: CONTEXTO.userId,
    });
    expect(response).toEqual({
      found: true,
      userId: 'usuario-1',
      email: 'ana@example.com',
      ciudadId: 7,
      ciudad: 'Caracas',
      entidadFederal: 'Distrito Capital',
      active: true,
      personaId: 'persona-1',
      fullName: 'Ana Pérez',
      profiles: [
        { id: 3, name: 'Pasajero' },
        { id: 4, name: 'Conductor' },
      ],
    });
  });

  it('AC-019: GetPersonasContext resuelve un lote (ausentes con found=false)', async () => {
    const response = await call<GetPersonasContextResponse>('GetPersonasContext', {
      personaIds: ['persona-1', 'persona-2'],
    });
    expect(response.personas).toEqual([
      {
        found: true,
        personaId: 'persona-1',
        userId: 'usuario-1',
        email: 'ana@example.com',
        fullName: 'Ana Pérez',
        active: true,
        ciudadId: 7,
      },
      {
        found: false,
        personaId: 'persona-2',
        userId: '',
        email: '',
        fullName: '',
        active: false,
        ciudadId: 0,
      },
    ]);
  });

  it('AC-019: GetPersonasContext con lista vacía → INVALID_ARGUMENT', async () => {
    const error = await callError('GetPersonasContext', { personaIds: [] });
    expect(error.code).toBe(grpc.status.INVALID_ARGUMENT);
  });

  it('AC-004: un userId inexistente → found=false, sin error de transporte', async () => {
    const response = await call<GetUserContextResponse>('GetUserContext', {
      userId: 'usuario-inexistente',
    });
    expect(response).toMatchObject({ found: false, userId: 'usuario-inexistente', profiles: [] });
    expect(response.email).toBe('');
    expect(response.active).toBe(false);
  });

  it('AC-006: userId en blanco → INVALID_ARGUMENT con mensaje genérico', async () => {
    const error = await callError('GetUserContext', { userId: '   ' });
    expect(error.code).toBe(grpc.status.INVALID_ARGUMENT);
    expect(error.details).toBe('invalid argument');
  });

  it('AC-007: fallo al resolver el contexto → INTERNAL genérico (sin detalle)', async () => {
    fallar = true;
    try {
      const error = await callError('GetUserContext', { userId: CONTEXTO.userId });
      expect(error.code).toBe(grpc.status.INTERNAL);
      expect(error.details).toBe('internal error');
      expect(error.details).not.toContain('Neon');
    } finally {
      fallar = false;
    }
  });

  it('AC-002/AC-010: GetJwks publica la clave pública sin material privado', async () => {
    const response = await call<GetJwksResponse>('GetJwks', {});
    const jwks = JSON.parse(response.jwksJson) as { keys: Record<string, unknown>[] };
    expect(jwks.keys).toHaveLength(1);

    const key = jwks.keys[0] as Record<string, unknown>;
    expect(key).toMatchObject({
      kty: 'OKP',
      crv: 'Ed25519',
      kid: 'test-1',
      alg: 'EdDSA',
      use: 'sig',
    });
    expect(typeof key.x).toBe('string');
    // Nunca material privado (`d`) ni la clave privada en claro.
    expect(key.d).toBeUndefined();
    expect(response.jwksJson).not.toContain('PRIVATE KEY');
    // Mismo documento que sirve el endpoint HTTP (mismo `JwtService.jwks()`).
    expect(jwks).toEqual(await jwt.jwks());
  });

  it('AC-012: los logs nunca contienen material privado', () => {
    const output = logs.join('\n');
    expect(output).not.toContain('PRIVATE KEY');
    expect(output).not.toContain(privateKey.export({ type: 'pkcs8', format: 'pem' }).toString());
  });
});

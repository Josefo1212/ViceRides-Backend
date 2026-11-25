import { generateKeyPairSync, randomUUID, type KeyObject } from 'node:crypto';
import * as grpc from '@grpc/grpc-js';
import { SignJWT, exportJWK } from 'jose';
import type { AuthClient } from '../../src/grpc/AuthClient.js';
import {
  loadAuthProto,
  type GetJwksResponse,
  type GetPersonasContextRequest,
  type GetPersonasContextResponse,
  type GetUserContextRequest,
  type GetUserContextResponse,
  type PersonaContext,
} from '../../src/grpc/authProto.js';

/** Usuario servido por el doble de `auth-service`. */
export interface AuthDoubleUser {
  readonly email: string;
  readonly personaId?: string;
  readonly fullName?: string;
  readonly ciudadId?: number;
  readonly ciudad?: string;
  readonly entidadFederal?: string;
  readonly active?: boolean;
  readonly profiles?: { id: number; name: string }[];
}

export interface AuthDoubleOptions {
  readonly kid?: string;
  readonly issuer?: string;
  readonly audience?: string;
  /** `userId` (sub) → datos de contexto. */
  readonly users?: ReadonlyMap<string, AuthDoubleUser>;
}

export interface SignInput {
  readonly sub: string;
  readonly email?: string;
  readonly perfiles?: number[];
  readonly kid?: string;
  readonly issuer?: string;
  readonly audience?: string;
  /** Vida del token (p. ej. `'5m'`, `'-1s'` para expirado). Por defecto `'5m'`. */
  readonly expiresIn?: string;
}

export interface AuthDouble {
  readonly address: string;
  readonly kid: string;
  readonly issuer: string;
  readonly audience: string;
  /** JWKS servido por `GetJwks` (cadena JSON, como en el contrato). */
  readonly jwksJson: string;
  /** Veces que se atendió `GetJwks`. */
  getJwksCount(): number;
  /** Firma un access token de prueba con la clave del doble (nunca se versiona). */
  signAccess(input: SignInput): Promise<string>;
  stop(): Promise<void>;
}

type UnaryHandler<Req, Res> = (
  call: grpc.ServerUnaryCall<Req, Res>,
  callback: grpc.sendUnaryData<Res>,
) => void;

const notFound = (userId: string): GetUserContextResponse => ({
  found: false,
  userId,
  email: '',
  ciudadId: 0,
  ciudad: '',
  entidadFederal: '',
  active: false,
  profiles: [],
  personaId: '',
  fullName: '',
});

/**
 * Servidor gRPC **real** en proceso que implementa `auth.proto` sobre el
 * **mismo** `.proto` (NFR-004): `GetJwks` sirve un JWKS de prueba y
 * `GetUserContext` responde desde un mapa. No toca la BD ni depende de
 * `auth-service` real.
 */
export const startAuthDouble = async (options: AuthDoubleOptions = {}): Promise<AuthDouble> => {
  const kid = options.kid ?? 'test-1';
  const issuer = options.issuer ?? 'viceRides-auth';
  const audience = options.audience ?? 'viceRides';
  const users = options.users ?? new Map<string, AuthDoubleUser>();

  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const jwk = await exportJWK(publicKey as KeyObject);
  const jwksJson = JSON.stringify({ keys: [{ ...jwk, kid, alg: 'EdDSA', use: 'sig' }] });

  let jwksCount = 0;

  const getJwks: UnaryHandler<Record<string, never>, GetJwksResponse> = (_call, callback) => {
    jwksCount += 1;
    callback(null, { jwksJson });
  };

  const getUserContext: UnaryHandler<GetUserContextRequest, GetUserContextResponse> = (
    call,
    callback,
  ) => {
    const { userId } = call.request;
    const user = users.get(userId);
    if (user === undefined) {
      callback(null, notFound(userId));
      return;
    }
    callback(null, {
      found: true,
      userId,
      email: user.email,
      ciudadId: user.ciudadId ?? 1,
      ciudad: user.ciudad ?? 'Ciudad de prueba',
      entidadFederal: user.entidadFederal ?? 'Entidad de prueba',
      active: user.active ?? true,
      profiles: user.profiles ?? [],
      personaId: user.personaId ?? '',
      fullName: user.fullName ?? '',
    });
  };

  // Índice por `personaId` para el RPC en lote (una identidad por persona).
  const personas = new Map<string, { userId: string; user: AuthDoubleUser }>();
  for (const [userId, user] of users) {
    if (user.personaId !== undefined) personas.set(user.personaId, { userId, user });
  }

  const getPersonasContext: UnaryHandler<GetPersonasContextRequest, GetPersonasContextResponse> = (
    call,
    callback,
  ) => {
    const personaIds = call.request.personaIds ?? [];
    const resolved: PersonaContext[] = personaIds.map((personaId) => {
      const entry = personas.get(personaId);
      if (entry === undefined) {
        return {
          found: false,
          personaId,
          userId: '',
          email: '',
          fullName: '',
          active: false,
          ciudadId: 0,
        };
      }
      return {
        found: true,
        personaId,
        userId: entry.userId,
        email: entry.user.email,
        fullName: entry.user.fullName ?? '',
        active: entry.user.active ?? true,
        ciudadId: entry.user.ciudadId ?? 1,
      };
    });
    callback(null, { personas: resolved });
  };

  const server = new grpc.Server();
  server.addService(loadAuthProto().serviceDefinition, {
    GetJwks: getJwks,
    GetUserContext: getUserContext,
    GetPersonasContext: getPersonasContext,
  });

  const port = await new Promise<number>((resolvePort, reject) => {
    server.bindAsync('127.0.0.1:0', grpc.ServerCredentials.createInsecure(), (error, boundPort) => {
      if (error) {
        reject(error);
        return;
      }
      resolvePort(boundPort);
    });
  });

  return {
    address: `127.0.0.1:${port}`,
    kid,
    issuer,
    audience,
    jwksJson,
    getJwksCount: () => jwksCount,
    signAccess: async (input) =>
      new SignJWT({ email: input.email ?? 'prueba@example.com', perfiles: input.perfiles ?? [1] })
        .setProtectedHeader({ alg: 'EdDSA', kid: input.kid ?? kid, typ: 'JWT' })
        .setSubject(input.sub)
        .setJti(randomUUID())
        .setIssuer(input.issuer ?? issuer)
        .setAudience(input.audience ?? audience)
        .setIssuedAt()
        .setExpirationTime(input.expiresIn ?? '5m')
        .sign(privateKey),
    stop: () =>
      new Promise<void>((resolveStop, reject) => {
        server.tryShutdown((error) => (error ? reject(error) : resolveStop()));
      }),
  };
};

/** Doble en memoria de `AuthClient` para pruebas sin transporte. */
export interface FakeAuthClient extends AuthClient {
  /** Programa el JWKS devuelto por `getJwks`. */
  setJwks(jwksJson: string): void;
  /** Hace que `getJwks` rechace (simula auth-service caído). */
  failJwks(error?: Error): void;
  /** Veces que se llamó a `getJwks`. */
  readonly jwksCalls: number;
  readonly closed: boolean;
}

export const createFakeAuthClient = (jwksJson = '{"keys":[]}'): FakeAuthClient => {
  let result: string | Error = jwksJson;
  let calls = 0;
  let closed = false;

  return {
    getJwks: async () => {
      calls += 1;
      if (result instanceof Error) throw result;
      return { jwksJson: result };
    },
    getUserContext: async (input) => notFound(input.userId),
    getPersonasContext: async (input) => ({
      personas: input.personaIds.map((personaId) => ({
        found: false,
        personaId,
        userId: '',
        email: '',
        fullName: '',
        active: false,
      })),
    }),
    close: () => {
      closed = true;
    },
    setJwks: (value) => {
      result = value;
    },
    failJwks: (error = new Error('auth-service no disponible')) => {
      result = error;
    },
    get jwksCalls() {
      return calls;
    },
    get closed() {
      return closed;
    },
  };
};

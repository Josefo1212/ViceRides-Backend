import { fileURLToPath } from 'node:url';
import * as grpc from '@grpc/grpc-js';
import { pino, type Logger } from 'pino';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CacheStore } from '../../src/cache/CacheStore.js';
import { loadQueryCatalog } from '../../src/cache/loader.js';
import type { Database } from '../../src/database/Database.js';
import { createGrpcServer, type GrpcServer } from '../../src/grpc/server.js';
import {
  Reason,
  loadCacheProto,
  type Ack,
  type ReloadPermissionsResponse,
  type ResolveAndAuthorizeActionResponse,
} from '../../src/grpc/proto.js';
import { createCacheRefresher } from '../../src/services/CacheRefresher.js';

const QUERIES_PATH = fileURLToPath(new URL('../../src/cache/queries.yaml', import.meta.url));
const queries = loadQueryCatalog(QUERIES_PATH);

const TOKEN = 'token-de-contrato';
const PERFIL_CON_PERMISO = 3;
const PERFIL_SIN_PERMISO = 9;

const nowSeconds = (): number => Math.floor(Date.now() / 1000);

const actionRows = {
  rows: [{ action: 'GET_MY_PROFILE', subsistema: 'Security', clase: 'Perfil', metodo: 'miPerfil' }],
};
const permissionRows = {
  rows: [
    { subsistema: 'Security', clase: 'Perfil', metodo: 'miPerfil', perfil_id: PERFIL_CON_PERMISO },
  ],
};

/** BD falsa: no toca Neon; `failing` simula una caída para probar `INTERNAL`. */
let failing = false;
const fakeDb = {
  query: async (sql: string) => {
    if (failing) throw new Error('Neon caído');
    return sql.includes('permiso_metodo') ? permissionRows : actionRows;
  },
} as unknown as Database;

/** Logger que captura las líneas emitidas (para comprobar que no filtra el token). */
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
const call = <Res>(method: string, request: unknown, metadata?: grpc.Metadata): Promise<Res> =>
  new Promise<Res>((resolve, reject) => {
    const fn = (client as unknown as Record<string, UnaryMethod | undefined>)[method];
    if (fn === undefined) {
      reject(new Error(`método gRPC desconocido: ${method}`));
      return;
    }
    // Los métodos generados usan `this`: hay que invocarlos sobre el cliente.
    fn.call(client, request, metadata ?? new grpc.Metadata(), (error, response) => {
      if (error !== null) {
        reject(error);
        return;
      }
      resolve(response as Res);
    });
  });

/** Invoca un RPC y devuelve el error gRPC (falla la prueba si no hubo error). */
const callError = async (
  method: string,
  request: unknown,
  metadata?: grpc.Metadata,
): Promise<grpc.ServiceError> => {
  try {
    await call(method, request, metadata);
  } catch (error) {
    return error as grpc.ServiceError;
  }
  throw new Error(`se esperaba un error de ${method}`);
};

const writeMetadata = (token = TOKEN): grpc.Metadata => {
  const metadata = new grpc.Metadata();
  metadata.set('x-cache-token', token);
  return metadata;
};

const resolve = (
  overrides: Record<string, unknown> = {},
): Promise<ResolveAndAuthorizeActionResponse> =>
  call<ResolveAndAuthorizeActionResponse>('ResolveAndAuthorizeAction', {
    jti: 'jti-base',
    userId: 'usuario-base',
    iat: nowSeconds(),
    perfilIds: [PERFIL_CON_PERMISO],
    action: 'GET_MY_PROFILE',
    ...overrides,
  });

describe('grpc/contract (servidor y cliente sobre el mismo cache.proto)', () => {
  beforeAll(async () => {
    const store = new CacheStore();
    store.replace({
      actionMap: new Map([
        ['GET_MY_PROFILE', { subsistema: 'Security', clase: 'Perfil', metodo: 'miPerfil' }],
      ]),
      permissionMethodMap: new Map([['Security_Perfil_miPerfil_3', true]]),
    });

    const refresher = createCacheRefresher({
      store,
      db: fakeDb,
      queries,
      intervalSeconds: 0,
      logger,
    });

    server = createGrpcServer({
      host: '127.0.0.1',
      port: 0,
      store,
      refresher,
      adminToken: TOKEN,
      logger,
      enableReflection: true,
    });

    const port = await server.start();
    const ClientCtor = grpc.makeGenericClientConstructor(
      loadCacheProto().serviceDefinition,
      'CacheService',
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

  it('AC-002/AC-015: el cliente real invoca ResolveAndAuthorizeAction', async () => {
    const response = await resolve();
    expect(response).toMatchObject({
      allowed: true,
      subsistema: 'Security',
      clase: 'Perfil',
      metodo: 'miPerfil',
      reason: Reason.OK,
    });
  });

  it('AC-004: action desconocida → UNKNOWN_ACTION sin ubicación', async () => {
    const response = await resolve({ action: 'NO_EXISTE' });
    expect(response).toMatchObject({
      allowed: false,
      subsistema: '',
      clase: '',
      metodo: '',
      reason: Reason.UNKNOWN_ACTION,
    });
  });

  it('AC-005: action conocida sin permiso → FORBIDDEN con ubicación', async () => {
    const response = await resolve({ perfilIds: [PERFIL_SIN_PERMISO] });
    expect(response).toMatchObject({
      allowed: false,
      subsistema: 'Security',
      clase: 'Perfil',
      metodo: 'miPerfil',
      reason: Reason.FORBIDDEN,
    });
  });

  it('AC-011: action vacía → INVALID_ARGUMENT con mensaje genérico', async () => {
    const error = await callError('ResolveAndAuthorizeAction', {
      jti: 'jti-base',
      userId: 'usuario-base',
      iat: nowSeconds(),
      perfilIds: [PERFIL_CON_PERMISO],
      action: '   ',
    });
    expect(error.code).toBe(grpc.status.INVALID_ARGUMENT);
    expect(error.details).toBe('invalid argument');
  });

  it('AC-009: RevokeToken sin credencial → UNAUTHENTICATED y no cambia el estado', async () => {
    const error = await callError('RevokeToken', { jti: 'jti-x', expiresAt: nowSeconds() + 600 });
    expect(error.code).toBe(grpc.status.UNAUTHENTICATED);
    // El estado no cambió: el jti sigue autorizando.
    expect((await resolve({ jti: 'jti-x' })).reason).toBe(Reason.OK);
  });

  it('AC-009: RevokeToken con credencial incorrecta → UNAUTHENTICATED', async () => {
    const error = await callError(
      'RevokeToken',
      { jti: 'jti-x', expiresAt: nowSeconds() + 600 },
      writeMetadata('token-incorrecto'),
    );
    expect(error.code).toBe(grpc.status.UNAUTHENTICATED);
  });

  it('AC-006: RevokeToken con credencial válida revoca el jti', async () => {
    const ack = await call<Ack>(
      'RevokeToken',
      { jti: 'jti-revocado', expiresAt: nowSeconds() + 600 },
      writeMetadata(),
    );
    expect(ack.ok).toBe(true);
    expect((await resolve({ jti: 'jti-revocado' })).reason).toBe(Reason.REVOKED);
  });

  it('AC-007: RevokeUserTokens invalida los tokens con iat < since', async () => {
    const since = nowSeconds();
    const ack = await call<Ack>(
      'RevokeUserTokens',
      { userId: 'usuario-revocado', since },
      writeMetadata(),
    );
    expect(ack.ok).toBe(true);

    const viejo = await resolve({ userId: 'usuario-revocado', iat: since - 60 });
    expect(viejo.reason).toBe(Reason.REVOKED);
    // iat >= since no se rechaza por esa marca (Q2).
    const nuevo = await resolve({ userId: 'usuario-revocado', iat: since });
    expect(nuevo.reason).toBe(Reason.OK);
  });

  it('AC-009: RevokeUserTokens sin credencial → UNAUTHENTICATED', async () => {
    const error = await callError('RevokeUserTokens', {
      userId: 'usuario-x',
      since: nowSeconds(),
    });
    expect(error.code).toBe(grpc.status.UNAUTHENTICATED);
  });

  it('AC-010: ReloadPermissions reconstruye y devuelve los conteos', async () => {
    const response = await call<ReloadPermissionsResponse>(
      'ReloadPermissions',
      {},
      writeMetadata(),
    );
    expect(response).toEqual({ ok: true, actionCount: 1, permissionCount: 1 });
  });

  it('AC-010: ReloadPermissions sin credencial → UNAUTHENTICATED', async () => {
    const error = await callError('ReloadPermissions', {});
    expect(error.code).toBe(grpc.status.UNAUTHENTICATED);
  });

  it('AC-010: si la recarga falla → INTERNAL y conserva los mapas', async () => {
    failing = true;
    try {
      const error = await callError('ReloadPermissions', {}, writeMetadata());
      expect(error.code).toBe(grpc.status.INTERNAL);
      expect(error.details).toBe('internal error');
    } finally {
      failing = false;
    }
    // Los mapas previos siguen en pie.
    expect((await resolve()).reason).toBe(Reason.OK);
  });

  it('AC-012: los errores son genéricos y la credencial nunca se registra', () => {
    const output = logs.join('\n');
    expect(output).not.toContain(TOKEN);
    expect(output).not.toContain('token-incorrecto');
  });
});

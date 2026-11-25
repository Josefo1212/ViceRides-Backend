import * as grpc from '@grpc/grpc-js';
import { pino, type Logger } from 'pino';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Usuario } from '../../src/bo/Session/Usuario.js';
import { loadAuthProto } from '../../src/grpc/authProto.js';
import { createGrpcServer, type GrpcServer } from '../../src/grpc/server.js';
import type { JwtService } from '../../src/services/JwtService.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * El `GetUserContext` no toca el `JwtService`; un doble vacío basta para montar
 * el servidor (solo se ejerce el handler que lanza).
 */
const jwtDoble = {} as unknown as JwtService;

/** BO `Session.Usuario` doble que siempre falla: fuerza la ruta de log de error. */
const usuarioQueFalla = {
  obtenerContexto: async (): Promise<never> => {
    throw new Error('Neon caído');
  },
} as unknown as Usuario;

/** Logger que captura las líneas emitidas (JSON, una por línea). */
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

/** Invoca un RPC unario con metadata y promete el error (el handler siempre falla). */
const callError = (method: string, metadata: grpc.Metadata): Promise<grpc.ServiceError> =>
  new Promise<grpc.ServiceError>((resolve, reject) => {
    const fn = (client as unknown as Record<string, UnaryMethod | undefined>)[method];
    if (fn === undefined) {
      reject(new Error(`método gRPC desconocido: ${method}`));
      return;
    }
    fn.call(client, { userId: 'usuario-1' }, metadata, (error) => {
      if (error !== null) {
        resolve(error);
        return;
      }
      reject(new Error(`se esperaba un error de ${method}`));
    });
  });

/** Último log de error del handler (el que incluye el `requestId` correlacionable). */
const logDeError = (): Record<string, unknown> | undefined => {
  const lineas = logs
    .map((line) => JSON.parse(line) as Record<string, unknown>)
    .filter((line) => line['msg'] === 'fallo al atender un RPC de identidad');
  return lineas.at(-1);
};

describe('grpc/contract — x-request-id por metadata (AC-011, FR-013)', () => {
  beforeAll(async () => {
    server = createGrpcServer({
      host: '127.0.0.1',
      port: 0,
      jwt: jwtDoble,
      usuario: usuarioQueFalla,
      logger,
      enableReflection: false,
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

  it('AC-011: usa el requestId de la metadata en el log del handler', async () => {
    const metadata = new grpc.Metadata();
    metadata.set('x-request-id', 'req-grpc-123');
    const error = await callError('GetUserContext', metadata);

    expect(error.code).toBe(grpc.status.INTERNAL);
    expect(logDeError()?.['requestId']).toBe('req-grpc-123');
  });

  it('AC-011: sin metadata, el requestId es un uuid', async () => {
    await callError('GetUserContext', new grpc.Metadata());

    expect(logDeError()?.['requestId']).toMatch(UUID);
  });

  it('AC-011/control #8: una metadata inválida se capa a un uuid', async () => {
    const metadata = new grpc.Metadata();
    metadata.set('x-request-id', 'id con espacio');
    await callError('GetUserContext', metadata);

    expect(logDeError()?.['requestId']).toMatch(UUID);
  });
});

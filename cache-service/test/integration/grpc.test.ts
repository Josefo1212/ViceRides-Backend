import { spawn, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import * as grpc from '@grpc/grpc-js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadConfig } from '../../src/config/env.js';
import { Database } from '../../src/database/Database.js';
import {
  loadCacheProto,
  Reason,
  type ResolveAndAuthorizeActionResponse,
} from '../../src/grpc/proto.js';

const SERVICE_ROOT = fileURLToPath(new URL('../..', import.meta.url));

const HTTP_PORT = 3099;
const GRPC_PORT = 50997;
const TOKEN = 'token-de-integracion';

/** Espera hasta que el servicio responda en `url` (o falla por timeout). */
const waitFor = async (url: string, timeoutMs = 30_000): Promise<Response> => {
  const deadline = Date.now() + timeoutMs;
  let lastError: unknown;
  while (Date.now() < deadline) {
    try {
      return await fetch(url);
    } catch (error) {
      lastError = error;
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
  }
  throw lastError instanceof Error ? lastError : new Error('timeout esperando el servicio');
};

/** Arranca `src/index.ts` como proceso real con el entorno indicado. */
const startService = (env: Record<string, string>): ChildProcess =>
  spawn(process.execPath, ['--import', 'tsx', 'src/index.ts'], {
    cwd: SERVICE_ROOT,
    env: { ...process.env, ...env },
    stdio: ['ignore', 'ignore', 'ignore'],
  });

type UnaryCallback = (error: grpc.ServiceError | null, response?: unknown) => void;
type UnaryMethod = (
  request: unknown,
  metadata: grpc.Metadata,
  callback: UnaryCallback,
) => grpc.ClientUnaryCall;

const nowSeconds = (): number => Math.floor(Date.now() / 1000);

/**
 * Integración del servidor gRPC contra la BD de **desarrollo** (Neon), sin
 * contenedores (ADR-0001). Provisiona su propio RBAC, arranca el servicio real y
 * lo consume con un cliente gRPC real sobre el mismo `cache.proto`.
 */
describe('servidor gRPC (integración)', () => {
  let db: Database;
  let client: grpc.Client;
  let child: ChildProcess;

  const sufijo = randomUUID().slice(0, 8);
  const subNombre = `CacheGrpcSub${sufijo}`;
  const claseNombre = `CacheGrpcClase${sufijo}`;
  const metodoNombre = 'metodoGrpcIT';
  const action = `CACHE_GRPC_IT_${sufijo}`;

  const subsistemas: number[] = [];
  const clases: number[] = [];
  const metodos: number[] = [];
  const perfiles: number[] = [];
  let perfilConId = 0;
  let perfilSinId = 0;

  const insertId = async (sql: string, params: unknown[]): Promise<number> => {
    const result = await db.query<{ id: number }>(sql, params);
    return result.rows[0]!.id;
  };

  const call = <Res>(method: string, request: unknown, metadata?: grpc.Metadata): Promise<Res> =>
    new Promise<Res>((resolve, reject) => {
      const fn = (client as unknown as Record<string, UnaryMethod | undefined>)[method];
      if (fn === undefined) {
        reject(new Error(`método gRPC desconocido: ${method}`));
        return;
      }
      fn.call(client, request, metadata ?? new grpc.Metadata(), (error, response) => {
        if (error !== null) {
          reject(error);
          return;
        }
        resolve(response as Res);
      });
    });

  const writeMetadata = (): grpc.Metadata => {
    const metadata = new grpc.Metadata();
    metadata.set('x-cache-token', TOKEN);
    return metadata;
  };

  beforeAll(async () => {
    db = new Database(loadConfig());

    const sub = await insertId(
      'INSERT INTO subsistema (nombre, activo) VALUES ($1, true) RETURNING id',
      [subNombre],
    );
    subsistemas.push(sub);
    const clase = await insertId(
      'INSERT INTO clase (subsistema_id, nombre, activo) VALUES ($1, $2, true) RETURNING id',
      [sub, claseNombre],
    );
    clases.push(clase);
    const metodo = await insertId(
      'INSERT INTO metodo (clase_id, nombre, action, activo) VALUES ($1, $2, $3, true) RETURNING id',
      [clase, metodoNombre, action],
    );
    metodos.push(metodo);

    perfilConId = await insertId(
      'INSERT INTO perfil (nombre_perfil, activo) VALUES ($1, true) RETURNING id',
      [`PerfilGrpcCon${sufijo}`],
    );
    perfilSinId = await insertId(
      'INSERT INTO perfil (nombre_perfil, activo) VALUES ($1, true) RETURNING id',
      [`PerfilGrpcSin${sufijo}`],
    );
    perfiles.push(perfilConId, perfilSinId);

    await db.query('INSERT INTO permiso_metodo (perfil_id, metodo_id) VALUES ($1, $2)', [
      perfilConId,
      metodo,
    ]);

    child = startService({
      HOST: '127.0.0.1',
      PORT: String(HTTP_PORT),
      GRPC_PORT: String(GRPC_PORT),
      LOG_LEVEL: 'silent',
      CACHE_REFRESH_SECONDS: '0',
      CACHE_ADMIN_TOKEN: TOKEN,
    });

    const ready = await waitFor(`http://127.0.0.1:${HTTP_PORT}/readyz`);
    expect(ready.status).toBe(200);

    const ClientCtor = grpc.makeGenericClientConstructor(
      loadCacheProto().serviceDefinition,
      'CacheService',
    );
    client = new ClientCtor(`127.0.0.1:${GRPC_PORT}`, grpc.credentials.createInsecure());
    await new Promise<void>((resolve, reject) => {
      client.waitForReady(Date.now() + 10_000, (error) => (error ? reject(error) : resolve()));
    });
  }, 60_000);

  afterAll(async () => {
    client?.close();
    if (child !== undefined && child.exitCode === null) child.kill('SIGKILL');
    await db.query('DELETE FROM permiso_metodo WHERE perfil_id = ANY($1::int[])', [perfiles]);
    await db.query('DELETE FROM metodo WHERE id = ANY($1::int[])', [metodos]);
    await db.query('DELETE FROM clase WHERE id = ANY($1::int[])', [clases]);
    await db.query('DELETE FROM subsistema WHERE id = ANY($1::int[])', [subsistemas]);
    await db.query('DELETE FROM perfil WHERE id = ANY($1::int[])', [perfiles]);
    await db.close();
  });

  it('AC-010: ReloadPermissions reconstruye el RBAC real desde Neon', async () => {
    const response = await call<{ ok: boolean; actionCount: number; permissionCount: number }>(
      'ReloadPermissions',
      {},
      writeMetadata(),
    );
    expect(response.ok).toBe(true);
    expect(response.actionCount).toBeGreaterThanOrEqual(1);
    expect(response.permissionCount).toBeGreaterThanOrEqual(1);
  });

  it('AC-003: autoriza una action sembrada con un perfil con permiso', async () => {
    const response = await call<ResolveAndAuthorizeActionResponse>('ResolveAndAuthorizeAction', {
      jti: `jti-${sufijo}`,
      userId: `usuario-${sufijo}`,
      iat: nowSeconds(),
      perfilIds: [perfilConId],
      action,
    });
    expect(response).toMatchObject({
      allowed: true,
      subsistema: subNombre,
      clase: claseNombre,
      metodo: metodoNombre,
      reason: Reason.OK,
    });
  });

  it('AC-005: deniega la misma action con un perfil sin permiso', async () => {
    const response = await call<ResolveAndAuthorizeActionResponse>('ResolveAndAuthorizeAction', {
      jti: `jti-${sufijo}`,
      userId: `usuario-${sufijo}`,
      iat: nowSeconds(),
      perfilIds: [perfilSinId],
      action,
    });
    expect(response).toMatchObject({ allowed: false, reason: Reason.FORBIDDEN });
  });

  it('AC-013: SIGTERM cierra gRPC, HTTP y el pool con código 0', async () => {
    const other = startService({
      HOST: '127.0.0.1',
      PORT: String(HTTP_PORT + 1),
      GRPC_PORT: String(GRPC_PORT + 1),
      LOG_LEVEL: 'silent',
      CACHE_REFRESH_SECONDS: '0',
      CACHE_ADMIN_TOKEN: TOKEN,
    });
    try {
      await waitFor(`http://127.0.0.1:${HTTP_PORT + 1}/readyz`);
      const exited = new Promise<number | null>((resolve) => other.on('close', resolve));
      other.kill('SIGTERM');
      expect(await exited).toBe(0);
    } finally {
      if (other.exitCode === null) other.kill('SIGKILL');
    }
  }, 40_000);

  it('AC-014: falla rápido (exit ≠ 0) sin CACHE_ADMIN_TOKEN', async () => {
    const other = startService({
      HOST: '127.0.0.1',
      PORT: String(HTTP_PORT + 2),
      GRPC_PORT: String(GRPC_PORT + 2),
      LOG_LEVEL: 'silent',
      CACHE_ADMIN_TOKEN: '',
    });
    const code = await new Promise<number | null>((resolve) => other.on('close', resolve));
    expect(code).not.toBe(0);
  }, 40_000);
});

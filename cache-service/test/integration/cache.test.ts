import { spawn, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildSnapshot, loadQueryCatalog } from '../../src/cache/loader.js';
import { loadConfig } from '../../src/config/env.js';
import { Database } from '../../src/database/Database.js';

const SERVICE_ROOT = fileURLToPath(new URL('../..', import.meta.url));
const QUERIES_PATH = fileURLToPath(new URL('../../src/cache/queries.yaml', import.meta.url));

/** Espera hasta que el servicio responda en `url` (o falla por timeout). */
const waitFor = async (url: string, timeoutMs = 20_000): Promise<Response> => {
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
    // CACHE_ADMIN_TOKEN es obligatoria desde 031 (AC-014): se aporta siempre.
    env: { ...process.env, CACHE_ADMIN_TOKEN: 'token-de-prueba', ...env },
    stdio: ['ignore', 'ignore', 'ignore'],
  });

/** Como `startService`, pero capturando el `stdout` (logs pino en JSON). */
const startServiceCapturing = (env: Record<string, string>): ChildProcess =>
  spawn(process.execPath, ['--import', 'tsx', 'src/index.ts'], {
    cwd: SERVICE_ROOT,
    env: { ...process.env, CACHE_ADMIN_TOKEN: 'token-de-prueba', ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

/** Espera a que la salida contenga un log JSON con `msg` (o falla por timeout). */
const waitForLog = async (
  output: () => string,
  msg: string,
  timeoutMs = 20_000,
): Promise<Record<string, unknown>> => {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    for (const line of output().split('\n')) {
      if (line.trim().length === 0) continue;
      try {
        const parsed = JSON.parse(line) as Record<string, unknown>;
        if (parsed.msg === msg) return parsed;
      } catch {
        // Línea no JSON (p. ej. de tsx): se ignora.
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`timeout esperando el log "${msg}"`);
};

/**
 * Integración de `cache-service` contra la BD de **desarrollo** (Neon), sin
 * contenedores (ADR-0001). Provisiona y limpia sus propios datos de RBAC; nunca
 * escribe desde el servicio (solo desde el arnés de pruebas).
 */
describe('carga del RBAC y salud (integración)', () => {
  let db: Database;
  let queries: ReturnType<typeof loadQueryCatalog>;
  let snapshot: Awaited<ReturnType<typeof buildSnapshot>>;

  const sufijo = randomUUID().slice(0, 8);
  const subInactivoNombre = `CacheInactivo${sufijo}`;
  const subActivoNombre = `CacheActivo${sufijo}`;
  const actionInactivo = `CACHE_IT_SUB_INACTIVO_${sufijo}`;
  const actionClaseInactiva = `CACHE_IT_CLASE_INACTIVA_${sufijo}`;
  const actionActivo = `CACHE_IT_ACTIVO_${sufijo}`;

  const subsistemas: number[] = [];
  const clases: number[] = [];
  const metodos: number[] = [];
  const perfiles: number[] = [];
  let perfilActivoId = 0;

  const insertId = async (sql: string, params: unknown[]): Promise<number> => {
    const result = await db.query<{ id: number }>(sql, params);
    return result.rows[0]!.id;
  };

  beforeAll(async () => {
    const config = loadConfig();
    db = new Database(config);
    queries = loadQueryCatalog(QUERIES_PATH);

    // Subsistema INACTIVO con un metodo activo → debe quedar fuera.
    const subInactivo = await insertId(
      'INSERT INTO subsistema (nombre, activo) VALUES ($1, false) RETURNING id',
      [subInactivoNombre],
    );
    subsistemas.push(subInactivo);
    const claseDeInactivo = await insertId(
      'INSERT INTO clase (subsistema_id, nombre, activo) VALUES ($1, $2, true) RETURNING id',
      [subInactivo, 'ClaseIT'],
    );
    clases.push(claseDeInactivo);
    metodos.push(
      await insertId(
        'INSERT INTO metodo (clase_id, nombre, action, activo) VALUES ($1, $2, $3, true) RETURNING id',
        [claseDeInactivo, 'metodoIT', actionInactivo],
      ),
    );

    // Subsistema ACTIVO con una clase INACTIVA → debe quedar fuera.
    const subActivo = await insertId(
      'INSERT INTO subsistema (nombre, activo) VALUES ($1, true) RETURNING id',
      [subActivoNombre],
    );
    subsistemas.push(subActivo);
    const claseInactiva = await insertId(
      'INSERT INTO clase (subsistema_id, nombre, activo) VALUES ($1, $2, false) RETURNING id',
      [subActivo, 'ClaseInactivaIT'],
    );
    clases.push(claseInactiva);
    metodos.push(
      await insertId(
        'INSERT INTO metodo (clase_id, nombre, action, activo) VALUES ($1, $2, $3, true) RETURNING id',
        [claseInactiva, 'metodoIT', actionClaseInactiva],
      ),
    );

    // Cadena completamente ACTIVA → debe aparecer.
    const claseActiva = await insertId(
      'INSERT INTO clase (subsistema_id, nombre, activo) VALUES ($1, $2, true) RETURNING id',
      [subActivo, 'ClaseActivaIT'],
    );
    clases.push(claseActiva);
    const metodoActivo = await insertId(
      'INSERT INTO metodo (clase_id, nombre, action, activo) VALUES ($1, $2, $3, true) RETURNING id',
      [claseActiva, 'metodoActivoIT', actionActivo],
    );
    metodos.push(metodoActivo);

    const perfilInactivoId = await insertId(
      'INSERT INTO perfil (nombre_perfil, activo) VALUES ($1, false) RETURNING id',
      [`PerfilInactivoIT${sufijo}`],
    );
    perfiles.push(perfilInactivoId);
    perfilActivoId = await insertId(
      'INSERT INTO perfil (nombre_perfil, activo) VALUES ($1, true) RETURNING id',
      [`PerfilActivoIT${sufijo}`],
    );
    perfiles.push(perfilActivoId);

    await db.query('INSERT INTO permiso_metodo (perfil_id, metodo_id) VALUES ($1, $2)', [
      perfilInactivoId,
      metodoActivo,
    ]);
    await db.query('INSERT INTO permiso_metodo (perfil_id, metodo_id) VALUES ($1, $2)', [
      perfilActivoId,
      metodoActivo,
    ]);

    snapshot = await buildSnapshot(db, queries);
  });

  afterAll(async () => {
    await db.query('DELETE FROM permiso_metodo WHERE perfil_id = ANY($1::int[])', [perfiles]);
    await db.query('DELETE FROM metodo WHERE id = ANY($1::int[])', [metodos]);
    await db.query('DELETE FROM clase WHERE id = ANY($1::int[])', [clases]);
    await db.query('DELETE FROM subsistema WHERE id = ANY($1::int[])', [subsistemas]);
    await db.query('DELETE FROM perfil WHERE id = ANY($1::int[])', [perfiles]);
    await db.close();
  });

  it('AC-013: las queries del catálogo devuelven el RBAC real (GET_MY_PROFILE)', () => {
    expect(snapshot.actionMap.get('GET_MY_PROFILE')).toEqual({
      subsistema: 'Security',
      clase: 'Perfil',
      metodo: 'miPerfil',
    });
  });

  it('AC-005: el ActionMap mapea las filas activas y omite las inactivas', () => {
    expect(snapshot.actionMap.get(actionActivo)).toEqual({
      subsistema: subActivoNombre,
      clase: 'ClaseActivaIT',
      metodo: 'metodoActivoIT',
    });
    expect(snapshot.actionMap.has(actionInactivo)).toBe(false);
    expect(snapshot.actionMap.has(actionClaseInactiva)).toBe(false);
  });

  it('AC-006: el PermissionMethodMap incluye perfiles activos y omite los inactivos', () => {
    const claveActiva = `${subActivoNombre}_ClaseActivaIT_metodoActivoIT_${perfilActivoId}`;
    expect(snapshot.permissionMethodMap.get(claveActiva)).toBe(true);

    const clavesDelMetodo = [...snapshot.permissionMethodMap.keys()].filter((clave) =>
      clave.includes(`_metodoActivoIT_`),
    );
    expect(clavesDelMetodo).toEqual([claveActiva]);
  });

  it('AC-009: el catálogo solo contiene SELECT y la capa de datos no escribe', () => {
    for (const definition of Object.values(queries)) {
      expect(definition.sql).toMatch(/^\s*SELECT/i);
    }
    expect('transaction' in db).toBe(false);
  });

  it('AC-001/AC-010: arranca, sirve /healthz y /readyz y cierra con SIGTERM', async () => {
    const child = startService({
      HOST: '127.0.0.1',
      PORT: '3097',
      LOG_LEVEL: 'silent',
      CACHE_REFRESH_SECONDS: '0',
    });
    try {
      const health = await waitFor('http://127.0.0.1:3097/healthz');
      expect(health.status).toBe(200);
      expect(await health.json()).toEqual({ status: 'ok' });

      const ready = await waitFor('http://127.0.0.1:3097/readyz');
      expect(ready.status).toBe(200);
      expect(await ready.json()).toEqual({ status: 'ready' });

      const exited = new Promise<number | null>((resolve) => child.on('close', resolve));
      child.kill('SIGTERM');
      expect(await exited).toBe(0);
    } finally {
      if (child.exitCode === null) child.kill('SIGKILL');
    }
  }, 40_000);

  it('AC-015: al arrancar registra el RBAC cargado en memoria con sus conteos', async () => {
    let salida = '';
    const child = startServiceCapturing({
      HOST: '127.0.0.1',
      PORT: '3099',
      LOG_LEVEL: 'info',
      CACHE_REFRESH_SECONDS: '0',
    });
    child.stdout?.setEncoding('utf8');
    child.stdout?.on('data', (chunk: string) => {
      salida += chunk;
    });
    try {
      const log = await waitForLog(() => salida, 'RBAC cargado en memoria');
      expect(log.actionCount).toBe(snapshot.actionMap.size);
      expect(log.permissionCount).toBe(snapshot.permissionMethodMap.size);
    } finally {
      const exited = new Promise<number | null>((resolve) => child.on('close', resolve));
      child.kill('SIGTERM');
      await exited;
      if (child.exitCode === null) child.kill('SIGKILL');
    }
  }, 40_000);

  it('AC-014: falla rápido (exit ≠ 0) si no puede cargar el RBAC', async () => {
    const child = startService({
      HOST: '127.0.0.1',
      PORT: '3098',
      LOG_LEVEL: 'silent',
      DATABASE_URL: 'postgresql://u:p@127.0.0.1:1/nope?sslmode=require',
      DB_CONNECTION_TIMEOUT_MS: '2000',
    });
    const code = await new Promise<number | null>((resolve) => child.on('close', resolve));
    expect(code).not.toBe(0);
  }, 40_000);
});

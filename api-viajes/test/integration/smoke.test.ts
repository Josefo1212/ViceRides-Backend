import { describe, expect, it } from 'vitest';

/**
 * Humo **manual** de punta a punta (Q1) — **NO** forma parte de `pnpm test`.
 *
 * Comprueba que `api-viajes` verifica de verdad un access token emitido por
 * `auth-service` y autoriza `GET_MY_CONTEXT` contra `cache-service` reales. Se
 * omite salvo que se active con `RUN_SMOKE=1`, porque necesita los tres
 * servicios en marcha.
 *
 * Requisitos previos:
 *   1. `auth-service` en marcha (HTTP `:3001`, gRPC `:50051`).
 *   2. `cache-service` en marcha (gRPC `:50052`).
 *   3. `auth-service/db/migrations/006_trips_actions.sql` aplicada y el RBAC
 *      recargado en `cache-service` (`ReloadPermissions` o reinicio); si no,
 *      `GET_MY_CONTEXT` responde `403 UNKNOWN_ACTION`.
 *   4. `api-viajes` en marcha (`pnpm run dev` o `pnpm run build && pnpm start`).
 *
 * Uso:
 *   RUN_SMOKE=1 pnpm exec vitest run test/integration/smoke.test.ts
 *
 * Variables opcionales: `SMOKE_AUTH_HTTP` (def. `http://127.0.0.1:3001`),
 * `SMOKE_VIAJES_HTTP` (def. `http://127.0.0.1:3002`), `SMOKE_IDENTIFIER` (def.
 * `admin_prueba@example.com`) y `SMOKE_PASSWORD` (def. `Password123`).
 */
const RUN = process.env.RUN_SMOKE === '1';
const AUTH_HTTP = process.env.SMOKE_AUTH_HTTP ?? 'http://127.0.0.1:3001';
const VIAJES_HTTP = process.env.SMOKE_VIAJES_HTTP ?? 'http://127.0.0.1:3002';
const IDENTIFIER = process.env.SMOKE_IDENTIFIER ?? 'admin_prueba@example.com';
const PASSWORD = process.env.SMOKE_PASSWORD ?? 'Password123';

describe.skipIf(!RUN)('humo manual: login real + POST /execute GET_MY_CONTEXT', () => {
  it('obtiene el token en auth-service y ejecuta la action en api-viajes', async () => {
    const login = await fetch(`${AUTH_HTTP}/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ identifier: IDENTIFIER, password: PASSWORD }),
    });
    expect(login.status).toBe(200);
    const accessToken = ((await login.json()) as { data: { accessToken: string } }).data
      .accessToken;
    expect(typeof accessToken).toBe('string');

    const execute = await fetch(`${VIAJES_HTTP}/execute`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${accessToken}` },
      body: JSON.stringify({ action: 'GET_MY_CONTEXT', params: {} }),
    });
    expect(execute.status).toBe(200);
    const body = (await execute.json()) as {
      ok: boolean;
      data: { userId: string; email: string; profiles: number[] };
    };
    expect(body.ok).toBe(true);
    expect(body.data.email).toBe(IDENTIFIER);
    expect(body.data.profiles.length).toBeGreaterThan(0);
  }, 30_000);
});

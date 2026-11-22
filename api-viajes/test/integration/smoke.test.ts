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
 *   3. Migraciones aplicadas: `auth-service` `006_trips_actions.sql`,
 *      `007_zona_actions.sql`, `008_fleet_actions.sql` y
 *      `009_trip_actions.sql`, y `api-viajes` `001_zona_campos.sql` y
 *      `002_vehiculo_activo.sql` (`pnpm run db:migrate` en cada servicio), con
 *      el RBAC recargado en `cache-service` (`ReloadPermissions` o reinicio);
 *      si no, las `actions` responden `403 UNKNOWN_ACTION`.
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

const login = async (): Promise<string> => {
  const response = await fetch(`${AUTH_HTTP}/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ identifier: IDENTIFIER, password: PASSWORD }),
  });
  expect(response.status).toBe(200);
  const accessToken = ((await response.json()) as { data: { accessToken: string } }).data
    .accessToken;
  expect(typeof accessToken).toBe('string');
  return accessToken;
};

const ejecutar = async (accessToken: string, action: string, params: Record<string, unknown>) =>
  fetch(`${VIAJES_HTTP}/execute`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${accessToken}` },
    body: JSON.stringify({ action, params }),
  });

describe.skipIf(!RUN)('humo manual: login real + POST /execute', () => {
  it('GET_MY_CONTEXT devuelve el contexto del usuario', async () => {
    const accessToken = await login();
    const execute = await ejecutar(accessToken, 'GET_MY_CONTEXT', {});
    expect(execute.status).toBe(200);
    const body = (await execute.json()) as {
      ok: boolean;
      data: { userId: string; email: string; profiles: number[] };
    };
    expect(body.ok).toBe(true);
    expect(body.data.email).toBe(IDENTIFIER);
    expect(body.data.profiles.length).toBeGreaterThan(0);
  }, 30_000);

  it('LIST_ZONES devuelve la página de zonas (migraciones 001 y 007 aplicadas)', async () => {
    const accessToken = await login();
    const execute = await ejecutar(accessToken, 'LIST_ZONES', { page: 1, pageSize: 5 });
    expect(execute.status).toBe(200);
    const body = (await execute.json()) as {
      ok: boolean;
      data: { items: unknown[]; page: number; pageSize: number; total: number };
    };
    expect(body.ok).toBe(true);
    expect(body.data.page).toBe(1);
    expect(body.data.pageSize).toBe(5);
    expect(Array.isArray(body.data.items)).toBe(true);
    expect(typeof body.data.total).toBe('number');
  }, 30_000);

  it('LIST_DRIVERS devuelve la página de conductores (migraciones 002 y 008 aplicadas)', async () => {
    const accessToken = await login();
    const execute = await ejecutar(accessToken, 'LIST_DRIVERS', { page: 1, pageSize: 5 });
    expect(execute.status).toBe(200);
    const body = (await execute.json()) as {
      ok: boolean;
      data: { items: unknown[]; page: number; pageSize: number; total: number };
    };
    expect(body.ok).toBe(true);
    expect(body.data.page).toBe(1);
    expect(body.data.pageSize).toBe(5);
    expect(Array.isArray(body.data.items)).toBe(true);
    expect(typeof body.data.total).toBe('number');
  }, 30_000);

  it('REQUEST_TRIP calcula la tarifa y CANCEL_TRIP conserva la fila (migración 009)', async () => {
    const accessToken = await login();

    const zonasResponse = await ejecutar(accessToken, 'LIST_ZONES', { pageSize: 100 });
    expect(zonasResponse.status).toBe(200);
    const zonasBody = (await zonasResponse.json()) as {
      data: { items: { id: number; isActive: boolean }[] };
    };
    const activas = zonasBody.data.items.filter((zona) => zona.isActive);
    expect(activas.length).toBeGreaterThanOrEqual(2);

    // El humo es repetible: cancela solicitudes propias previas antes de crear.
    const previasResponse = await ejecutar(accessToken, 'LIST_MY_TRIPS', {
      estado: 'REQUESTED',
      pageSize: 100,
    });
    expect(previasResponse.status).toBe(200);
    const previas = (await previasResponse.json()) as { data: { items: { id: string }[] } };
    for (const viaje of previas.data.items) {
      await ejecutar(accessToken, 'CANCEL_TRIP', { tripId: viaje.id });
    }

    const solicitud = await ejecutar(accessToken, 'REQUEST_TRIP', {
      origenZonaId: activas[0]!.id,
      destinoZonaId: activas[1]!.id,
      distanciaKm: 5,
    });
    const texto = await solicitud.text();
    expect(solicitud.status, texto).toBe(200);
    const creado = JSON.parse(texto) as {
      data: { id: string; status: string; totalAmount: number };
    };
    expect(creado.data.status).toBe('REQUESTED');
    expect(creado.data.totalAmount).toBeGreaterThan(0);

    const cancelacion = await ejecutar(accessToken, 'CANCEL_TRIP', { tripId: creado.data.id });
    expect(cancelacion.status).toBe(200);
    const cancelado = (await cancelacion.json()) as {
      data: { status: string; cancelledBy: string };
    };
    expect(cancelado.data).toMatchObject({ status: 'CANCELLED', cancelledBy: 'PASSENGER' });
  }, 30_000);
});

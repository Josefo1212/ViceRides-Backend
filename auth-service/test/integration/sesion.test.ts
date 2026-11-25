import { createHash, randomUUID } from 'node:crypto';
import { createLocalJWKSet, decodeJwt, jwtVerify, type JSONWebKeySet } from 'jose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../../src/app.js';
import { loadConfig } from '../../src/config/env.js';
import { Database } from '../../src/database/Database.js';
import { createLogger } from '../../src/lib/logger.js';
import { createFakeCacheClient, type FakeCacheClient } from '../support/cache.js';
import { provisionFixtures, type AuthFixtures } from './support/auth-fixtures.js';

const COOKIE = 'vr_refresh';
const sha256 = (value: string): string => createHash('sha256').update(value).digest('hex');

interface ConHeaders {
  headers: Record<string, string | string[] | undefined>;
}

/** Primer `Set-Cookie` de la respuesta (o `undefined`). */
const setCookie = (response: ConHeaders): string | undefined => {
  const header = response.headers['set-cookie'];
  return Array.isArray(header) ? header[0] : header;
};

/** Valor del refresh dentro del `Set-Cookie`, o `undefined`. */
const cookieDe = (response: ConHeaders): string | undefined => {
  const raw = setCookie(response);
  if (raw === undefined) return undefined;
  const [par] = raw.split(';');
  const [name, ...resto] = (par ?? '').split('=');
  return name === COOKIE ? resto.join('=') : undefined;
};

/**
 * Integración de la sesión (login, refresh, logout y JWKS) contra la BD de
 * desarrollo (Neon), sin contenedores (ADR-0001). Crea sus propios usuarios y
 * limpia en `afterAll` (incluye `refresh_token`).
 */
describe('sesión: login, refresh, logout y JWKS (integración)', () => {
  let db: Database;
  let app: ReturnType<typeof buildApp>;
  let fixtures: AuthFixtures;
  let cache: FakeCacheClient;
  const emails: string[] = [];

  beforeAll(async () => {
    // Parámetros de bajo costo: la suite no necesita el coste de producción.
    process.env.ARGON2_MEMORY_KIB = '1024';
    process.env.ARGON2_TIME_COST = '1';
    process.env.ARGON2_PARALLELISM = '1';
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
  });

  afterAll(async () => {
    await app.close();
    await fixtures.cleanup(emails);
    await db.close();
  });

  const registrar = async () => {
    const email = `sesion-${randomUUID()}@example.com`;
    const username = `sesion${randomUUID().slice(0, 8)}`;
    const password = 'Secreta123';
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
        username,
        password,
      },
    });
    expect(response.statusCode).toBe(201);
    return { userId: response.json().data.userId as string, email, username, password };
  };

  const login = (identifier: string, password: string) =>
    app.inject({ method: 'POST', url: '/login', payload: { identifier, password } });

  const refresh = (token: string | undefined) =>
    app.inject({
      method: 'POST',
      url: '/refresh',
      headers: token === undefined ? {} : { cookie: `${COOKIE}=${token}` },
    });

  const logout = (headers: Record<string, string> = {}) =>
    app.inject({ method: 'POST', url: '/logout', headers });

  const activasDe = async (usuarioId: string): Promise<number> => {
    const fila = await db.query(
      'SELECT count(*)::int AS n FROM refresh_token WHERE usuario_id = $1 AND revocado_en IS NULL',
      [usuarioId],
    );
    return fila.rows[0]?.n as number;
  };

  const filaPorToken = async (usuarioId: string, token: string) => {
    const fila = await db.query(
      'SELECT id, familia_id, revocado_en, reemplazado_por FROM refresh_token WHERE usuario_id = $1 AND token_hash = $2',
      [usuarioId, sha256(token)],
    );
    return fila.rows[0] as
      | { id: string; familia_id: string; revocado_en: Date | null; reemplazado_por: string | null }
      | undefined;
  };

  it('AC-001: login emite access token y cookie HttpOnly con refresh opaco', async () => {
    const creado = await registrar();
    const response = await login(creado.username, creado.password);

    expect(response.statusCode).toBe(200);
    const body = response.json();
    expect(body.ok).toBe(true);
    expect(body.data.tokenType).toBe('Bearer');
    expect(body.data.expiresIn).toBe(900);
    expect(typeof body.data.accessToken).toBe('string');
    expect(body.data.user).toMatchObject({
      id: creado.userId,
      email: creado.email,
      username: creado.username,
    });
    expect(body.data.user.profiles).toEqual([{ id: expect.any(Number), name: 'Pasajero' }]);

    const raw = setCookie(response) as string;
    expect(raw).toContain(`${COOKIE}=`);
    expect(raw).toContain('HttpOnly');
    expect(raw).toContain('Path=/api/auth');
    expect(raw).toContain('SameSite=Lax');

    const filas = await db.query(
      'SELECT token_hash, familia_id, revocado_en FROM refresh_token WHERE usuario_id = $1',
      [creado.userId],
    );
    expect(filas.rowCount).toBe(1);
    expect(filas.rows[0]?.revocado_en).toBeNull();
    expect(filas.rows[0]?.token_hash).toHaveLength(64);
  });

  it('AC-002: credenciales inválidas no emiten sesión ni cookie', async () => {
    const creado = await registrar();
    const response = await login(creado.username, 'incorrecta');

    expect(response.statusCode).toBe(401);
    expect(response.json().code).toBe('AUTH_INVALID_CREDENTIALS');
    expect(response.headers['set-cookie']).toBeUndefined();
    expect(await activasDe(creado.userId)).toBe(0);
  });

  it('AC-003: cuenta inactiva y cuenta bloqueada se rechazan sin cookie', async () => {
    const inactivo = await registrar();
    await db.query('UPDATE usuario SET activo = false WHERE id = $1', [inactivo.userId]);
    const deshabilitado = await login(inactivo.username, inactivo.password);
    expect(deshabilitado.statusCode).toBe(403);
    expect(deshabilitado.json().code).toBe('AUTH_ACCOUNT_DISABLED');
    expect(deshabilitado.headers['set-cookie']).toBeUndefined();

    const bloqueado = await registrar();
    await db.query(
      "UPDATE usuario SET bloqueado_hasta = now() + interval '15 minutes' WHERE id = $1",
      [bloqueado.userId],
    );
    const locked = await login(bloqueado.username, bloqueado.password);
    expect(locked.statusCode).toBe(423);
    expect(locked.json().code).toBe('AUTH_ACCOUNT_LOCKED');
    expect(locked.headers['set-cookie']).toBeUndefined();
  });

  it('AC-004: el access token se verifica con la clave pública y trae los claims', async () => {
    const creado = await registrar();
    const { accessToken } = (await login(creado.username, creado.password)).json().data;

    const jwks = (
      await app.inject({ method: 'GET', url: '/.well-known/jwks.json' })
    ).json() as JSONWebKeySet;
    const { payload } = await jwtVerify(accessToken, createLocalJWKSet(jwks), {
      issuer: 'viceRides-auth',
      audience: 'viceRides',
    });

    expect(payload.sub).toBe(creado.userId);
    expect(payload.email).toBe(creado.email);
    expect(payload.perfiles).toEqual([expect.any(Number)]);
    expect(typeof payload.jti).toBe('string');
    expect((payload.exp as number) - (payload.iat as number)).toBe(900);
  });

  it('AC-005: JWKS publica la clave pública sin autenticación', async () => {
    const response = await app.inject({ method: 'GET', url: '/.well-known/jwks.json' });
    expect(response.statusCode).toBe(200);

    const body = response.json();
    expect(body.keys).toHaveLength(1);
    expect(body.keys[0]).toMatchObject({ kty: 'OKP', crv: 'Ed25519', use: 'sig', alg: 'EdDSA' });
    expect(body.keys[0].d).toBeUndefined();
  });

  it('AC-006: refresh rota el token y encadena la misma familia', async () => {
    const creado = await registrar();
    const cookie1 = cookieDe(await login(creado.username, creado.password)) as string;

    const response = await refresh(cookie1);
    expect(response.statusCode).toBe(200);
    expect(typeof response.json().data.accessToken).toBe('string');
    const cookie2 = cookieDe(response) as string;
    expect(cookie2).not.toBe(cookie1);

    const vieja = await filaPorToken(creado.userId, cookie1);
    const nueva = await filaPorToken(creado.userId, cookie2);
    expect(vieja?.revocado_en).not.toBeNull();
    expect(vieja?.familia_id).toBe(nueva?.familia_id);
    expect(vieja?.reemplazado_por).toBe(nueva?.id);
    expect(nueva?.revocado_en).toBeNull();
  });

  it('AC-007: reutilizar un refresh rotado revoca toda la familia', async () => {
    const creado = await registrar();
    const cookie1 = cookieDe(await login(creado.username, creado.password)) as string;
    await refresh(cookie1);

    const reuse = await refresh(cookie1);
    expect(reuse.statusCode).toBe(401);
    expect(reuse.json().code).toBe('AUTH_REFRESH_INVALID');
    expect(await activasDe(creado.userId)).toBe(0);
  });

  it('AC-008: un refresh expirado o revocado se rechaza', async () => {
    const creado = await registrar();

    const expirado = `expirado-${randomUUID()}`;
    await db.query(
      `INSERT INTO refresh_token (usuario_id, familia_id, token_hash, expira_en)
       VALUES ($1, $2, $3, now() - interval '1 day')`,
      [creado.userId, randomUUID(), sha256(expirado)],
    );
    const expiradoRes = await refresh(expirado);
    expect(expiradoRes.statusCode).toBe(401);
    expect(expiradoRes.json().code).toBe('AUTH_REFRESH_INVALID');

    const cookie = cookieDe(await login(creado.username, creado.password)) as string;
    await logout({ cookie: `${COOKIE}=${cookie}` });
    const revocadoRes = await refresh(cookie);
    expect(revocadoRes.statusCode).toBe(401);
    expect(revocadoRes.json().code).toBe('AUTH_REFRESH_INVALID');
  });

  it('AC-009: el refresh de un usuario inactivo se rechaza y revoca la familia', async () => {
    const creado = await registrar();
    const cookie = cookieDe(await login(creado.username, creado.password)) as string;
    await db.query('UPDATE usuario SET activo = false WHERE id = $1', [creado.userId]);

    const response = await refresh(cookie);
    expect(response.statusCode).toBe(401);
    expect(response.json().code).toBe('AUTH_REFRESH_INVALID');
    expect(await activasDe(creado.userId)).toBe(0);
  });

  it('AC-010/AC-012: logout revoca la familia, limpia la cookie y registra el jti', async () => {
    const creado = await registrar();
    const loginRes = await login(creado.username, creado.password);
    const { accessToken } = loginRes.json().data;
    const cookie = cookieDe(loginRes) as string;

    const response = await logout({
      cookie: `${COOKIE}=${cookie}`,
      authorization: `Bearer ${accessToken}`,
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ ok: true, data: { loggedOut: true } });

    const cleared = setCookie(response) as string;
    expect(cleared).toContain(`${COOKIE}=`);
    expect(cleared).toContain('Expires=Thu, 01 Jan 1970');
    expect(await activasDe(creado.userId)).toBe(0);

    const jti = decodeJwt(accessToken).jti as string;
    expect(cache.revokedTokens).toContainEqual({ jti, expiresAt: decodeJwt(accessToken).exp });

    const repetido = await logout();
    expect(repetido.statusCode).toBe(200);
    expect(repetido.json()).toMatchObject({ ok: true, data: { loggedOut: true } });
  });

  it('AC-007/AC-008 (005): logout notifica RevokeToken best-effort', async () => {
    const creado = await registrar();
    const loginRes = await login(creado.username, creado.password);
    const { accessToken } = loginRes.json().data;
    const claims = decodeJwt(accessToken);

    const response = await logout({ authorization: `Bearer ${accessToken}` });
    expect(response.statusCode).toBe(200);
    expect(cache.revokedTokens).toContainEqual({ jti: claims.jti, expiresAt: claims.exp });

    // AC-008: si la notificación falla, `logout` responde igual (best-effort).
    cache.failRevoke();
    try {
      const otro = await registrar();
      const otroToken = (await login(otro.username, otro.password)).json().data.accessToken;
      const conFallo = await logout({ authorization: `Bearer ${otroToken}` });
      expect(conFallo.statusCode).toBe(200);
      expect(conFallo.json()).toMatchObject({ ok: true, data: { loggedOut: true } });
    } finally {
      cache.failRevoke(null);
    }
  });

  it('AC-011: el refresh se guarda solo como hash SHA-256, nunca en claro', async () => {
    const creado = await registrar();
    const response = await login(creado.username, creado.password);
    const cookie = cookieDe(response) as string;

    const filas = await db.query('SELECT token_hash FROM refresh_token WHERE usuario_id = $1', [
      creado.userId,
    ]);
    expect(filas.rows[0]?.token_hash).toBe(sha256(cookie));
    expect(JSON.stringify(response.json())).not.toContain(cookie);
  });
});

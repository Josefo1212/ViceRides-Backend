import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../../src/app.js';
import { loadConfig } from '../../src/config/env.js';
import { Database } from '../../src/database/Database.js';
import { createLogger } from '../../src/lib/logger.js';
import { provisionFixtures, type AuthFixtures } from './support/auth-fixtures.js';

/**
 * Integración de `POST /register` contra la BD de desarrollo (Neon), sin
 * contenedores (ADR-0001). Crea datos con valores únicos y los limpia al final.
 */
describe('POST /register (integración)', () => {
  let db: Database;
  let app: ReturnType<typeof buildApp>;
  let fixtures: AuthFixtures;
  const emails: string[] = [];

  beforeAll(async () => {
    // Parámetros de bajo costo: la suite no necesita el coste de producción.
    process.env.ARGON2_MEMORY_KIB = '1024';
    process.env.ARGON2_TIME_COST = '1';
    process.env.ARGON2_PARALLELISM = '1';
    const config = loadConfig();
    db = new Database(config);
    app = buildApp({
      config,
      db,
      logger: createLogger({ level: 'silent', serviceName: 'auth-test' }),
    });
    fixtures = await provisionFixtures(db);
  });

  afterAll(async () => {
    await app.close();
    await fixtures.cleanup(emails);
    await db.close();
  });

  const cuerpo = (overrides: Record<string, unknown> = {}): Record<string, unknown> => ({
    idCard: `V${randomUUID().slice(0, 8)}`,
    firstName: 'Ana',
    lastName: 'Pérez',
    email: `ana-${randomUUID()}@example.com`,
    phone: '+584121234567',
    cityId: fixtures.ciudadId,
    username: `ana-${randomUUID().slice(0, 10)}`,
    password: 'Secreta123',
    ...overrides,
  });

  const registrar = async (payload: Record<string, unknown>) => {
    if (typeof payload.email === 'string') emails.push(payload.email);
    return app.inject({ method: 'POST', url: '/register', payload });
  };

  it('AC-001: registra y normaliza email/username a minúsculas', async () => {
    const email = `Ana-${randomUUID()}@Example.com`;
    const username = `Ana${randomUUID().slice(0, 8)}`;
    const response = await registrar({ ...cuerpo(), email, username });

    expect(response.statusCode).toBe(201);
    const body = response.json();
    expect(body.ok).toBe(true);
    expect(body.data.email).toBe(email.toLowerCase());
    expect(body.data.username).toBe(username.toLowerCase());
    expect(body.data.profiles).toEqual([{ id: expect.any(Number), name: 'Pasajero' }]);

    const usuario = await db.query(
      'SELECT u.id FROM usuario u JOIN persona p ON p.id = u.persona_id WHERE p.email = $1',
      [email.toLowerCase()],
    );
    expect(usuario.rowCount).toBe(1);
    const perfiles = await db.query('SELECT perfil_id FROM usuario_perfil WHERE usuario_id = $1', [
      body.data.userId,
    ]);
    expect(perfiles.rowCount).toBe(1);
  });

  it('AC-002: rechaza un cuerpo inválido con problem+json', async () => {
    const response = await registrar({ ...cuerpo(), password: 'corta' });
    expect(response.statusCode).toBe(400);
    expect(response.headers['content-type']).toContain('application/problem+json');
    expect(response.json().code).toBe('VALIDATION_ERROR');
  });

  it('AC-003: rechaza duplicados sin dejar filas parciales', async () => {
    const base = cuerpo();
    const primero = await registrar(base);
    expect(primero.statusCode).toBe(201);

    const duplicado = await registrar({ ...cuerpo(), email: base.email, idCard: base.idCard });
    expect(duplicado.statusCode).toBe(409);
    expect(duplicado.json().code).toBe('AUTH_DUPLICATE');

    const personas = await db.query('SELECT count(*)::int AS n FROM persona WHERE email = $1', [
      base.email,
    ]);
    expect(personas.rows[0]?.n).toBe(1);
    const usuarios = await db.query(
      'SELECT count(*)::int AS n FROM usuario u JOIN persona p ON p.id = u.persona_id WHERE p.email = $1',
      [base.email],
    );
    expect(usuarios.rows[0]?.n).toBe(1);
  });

  it('AC-004: rechaza una ciudad inexistente', async () => {
    const response = await registrar({ ...cuerpo(), cityId: 999_999_999 });
    expect(response.statusCode).toBe(400);
    expect(response.json().code).toBe('VALIDATION_ERROR');
  });

  it('AC-005: guarda la contraseña como hash argon2id, nunca en claro', async () => {
    const payload = { ...cuerpo(), password: 'Secreta123' };
    const response = await registrar(payload);
    expect(response.statusCode).toBe(201);

    const fila = await db.query(
      'SELECT u.password_hash FROM usuario u JOIN persona p ON p.id = u.persona_id WHERE p.email = $1',
      [payload.email],
    );
    const hash = fila.rows[0]?.password_hash as string;
    expect(hash.startsWith('$argon2id$')).toBe(true);
    expect(hash).not.toContain('Secreta123');
    expect(JSON.stringify(response.json())).not.toContain('Secreta123');
  });
});

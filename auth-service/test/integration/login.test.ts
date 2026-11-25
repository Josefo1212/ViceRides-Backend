import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadQueryCatalog } from '../../src/bo/Session/loader.js';
import { Usuario } from '../../src/bo/Session/Usuario.js';
import { loadConfig } from '../../src/config/env.js';
import { Database } from '../../src/database/Database.js';
import type { ErrorNegocio } from '../../src/errors/ErrorNegocio.js';
import { createPasswordService, type PasswordService } from '../../src/services/PasswordService.js';
import { provisionFixtures, type AuthFixtures } from './support/auth-fixtures.js';

const QUERIES_PATH = fileURLToPath(new URL('../../src/bo/Session/queries.yaml', import.meta.url));

interface EstadoUsuario {
  intentos_fallidos: number;
  bloqueado_hasta: Date | null;
  ultimo_acceso: Date | null;
  updated_at: Date;
}

/**
 * Integración de la verificación de credenciales (BO `Usuario`) contra la BD de
 * desarrollo (Neon), sin contenedores (ADR-0001). El `POST /login` que la
 * expone llega en la spec 003.
 */
describe('verificación de credenciales (integración)', () => {
  let db: Database;
  let password: PasswordService;
  let usuario: Usuario;
  let fixtures: AuthFixtures;
  const emails: string[] = [];
  /** Metadatos de prueba (la auditoría no tiene puerto cableado aquí: no-op). */
  const meta = { requestId: 'test-login', ip: '203.0.113.7' };

  beforeAll(async () => {
    process.env.ARGON2_MEMORY_KIB = '1024';
    process.env.ARGON2_TIME_COST = '1';
    process.env.ARGON2_PARALLELISM = '1';
    const config = loadConfig();
    db = new Database(config);
    password = createPasswordService({ memoryCost: 1024, timeCost: 1, parallelism: 1 });
    usuario = new Usuario(db, {
      password,
      lockout: { maxIntentos: 3, minutosBloqueo: 15 },
      queries: loadQueryCatalog(QUERIES_PATH),
    });
    fixtures = await provisionFixtures(db);
  });

  afterAll(async () => {
    await fixtures.cleanup(emails);
    await db.close();
  });

  const crearUsuario = async (clave = 'Secreta123') => {
    const email = `login-${randomUUID()}@example.com`;
    const username = `login${randomUUID().slice(0, 8)}`;
    emails.push(email);
    const { userId } = await usuario.registrar(
      {
        idCard: `V${randomUUID().slice(0, 8)}`,
        firstName: 'Luis',
        lastName: 'Gómez',
        email,
        phone: '+584141234567',
        cityId: fixtures.ciudadId,
        username,
        password: clave,
      },
      meta,
    );
    return { userId, email, username, password: clave };
  };

  const estadoUsuario = async (id: string): Promise<EstadoUsuario> => {
    const fila = await db.query(
      'SELECT intentos_fallidos, bloqueado_hasta, ultimo_acceso, updated_at FROM usuario WHERE id = $1',
      [id],
    );
    return fila.rows[0] as EstadoUsuario;
  };

  const capturar = async (fn: () => Promise<unknown>): Promise<ErrorNegocio> => {
    try {
      await fn();
    } catch (error) {
      return error as ErrorNegocio;
    }
    throw new Error('la operación no lanzó');
  };

  it('AC-006: credenciales correctas devuelven la identidad y reinician el estado', async () => {
    const creado = await crearUsuario();
    const identidad = await usuario.verificarCredenciales(
      {
        identifier: creado.username,
        password: creado.password,
      },
      meta,
    );

    expect(identidad.usuarioId).toBe(creado.userId);
    expect(identidad.email).toBe(creado.email);
    expect(identidad.perfiles).toEqual([{ id: expect.any(Number), name: 'Pasajero' }]);

    const estado = await estadoUsuario(creado.userId);
    expect(estado.intentos_fallidos).toBe(0);
    expect(estado.bloqueado_hasta).toBeNull();
    expect(estado.ultimo_acceso).not.toBeNull();
  });

  it('AC-006: acepta el email como identificador', async () => {
    const creado = await crearUsuario();
    const identidad = await usuario.verificarCredenciales(
      {
        identifier: creado.email,
        password: creado.password,
      },
      meta,
    );
    expect(identidad.usuarioId).toBe(creado.userId);
  });

  it('AC-007: contraseña incorrecta usa el code genérico e incrementa intentos', async () => {
    const creado = await crearUsuario();
    await expect(
      usuario.verificarCredenciales({ identifier: creado.username, password: 'incorrecta' }, meta),
    ).rejects.toMatchObject({ code: 'AUTH_INVALID_CREDENTIALS' });

    const estado = await estadoUsuario(creado.userId);
    expect(estado.intentos_fallidos).toBe(1);
  });

  it('AC-008: al alcanzar el umbral bloquea y luego rechaza sin incrementar', async () => {
    const creado = await crearUsuario();
    for (let intento = 0; intento < 3; intento += 1) {
      await expect(
        usuario.verificarCredenciales(
          { identifier: creado.username, password: 'incorrecta' },
          meta,
        ),
      ).rejects.toMatchObject({ code: 'AUTH_INVALID_CREDENTIALS' });
    }

    const bloqueado = await estadoUsuario(creado.userId);
    expect(bloqueado.intentos_fallidos).toBe(0);
    expect(bloqueado.bloqueado_hasta).not.toBeNull();
    expect(bloqueado.bloqueado_hasta?.getTime()).toBeGreaterThan(Date.now());

    await expect(
      usuario.verificarCredenciales(
        { identifier: creado.username, password: creado.password },
        meta,
      ),
    ).rejects.toMatchObject({ code: 'AUTH_ACCOUNT_LOCKED' });

    const tras = await estadoUsuario(creado.userId);
    expect(tras.intentos_fallidos).toBe(0);
  });

  it('AC-009: una cuenta inactiva se rechaza aunque la contraseña sea correcta', async () => {
    const creado = await crearUsuario();
    await db.query('UPDATE usuario SET activo = false WHERE id = $1', [creado.userId]);
    await expect(
      usuario.verificarCredenciales(
        { identifier: creado.username, password: creado.password },
        meta,
      ),
    ).rejects.toMatchObject({ code: 'AUTH_ACCOUNT_DISABLED' });
  });

  it('AC-010: usuario inexistente y contraseña incorrecta comparten code y mensaje', async () => {
    const creado = await crearUsuario();
    const inexistente = await capturar(() =>
      usuario.verificarCredenciales({ identifier: `nadie-${randomUUID()}`, password: 'x' }, meta),
    );
    const incorrecta = await capturar(() =>
      usuario.verificarCredenciales({ identifier: creado.username, password: 'mal' }, meta),
    );

    expect(inexistente.code).toBe('AUTH_INVALID_CREDENTIALS');
    expect(incorrecta.code).toBe('AUTH_INVALID_CREDENTIALS');
    expect(inexistente.message).toBe(incorrecta.message);
  });

  it('AC-011: el acierto fija updated_at por la aplicación (sin triggers)', async () => {
    const creado = await crearUsuario();
    const antes = await estadoUsuario(creado.userId);

    await usuario.verificarCredenciales(
      {
        identifier: creado.username,
        password: creado.password,
      },
      meta,
    );

    const despues = await estadoUsuario(creado.userId);
    expect(despues.ultimo_acceso).not.toBeNull();
    expect(despues.updated_at.getTime()).toBe(despues.ultimo_acceso?.getTime());
    expect(despues.updated_at.getTime()).toBeGreaterThanOrEqual(antes.updated_at.getTime());
  });
});

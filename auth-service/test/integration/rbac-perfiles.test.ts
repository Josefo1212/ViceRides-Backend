import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { Perfil } from '../../src/bo/Security/Perfil.js';
import { loadConfig } from '../../src/config/env.js';
import { Database } from '../../src/database/Database.js';
import { ErrorNegocio } from '../../src/errors/ErrorNegocio.js';
import type { UserContext } from '../../src/lib/context.js';
import { setInvalidationPort, type InvalidationPort } from '../../src/lib/invalidation.js';
import { gestorPerfilesTemporales, nombrePerfilTemporal } from './support/rbac-fixtures.js';

const MIGRATION_001 = fileURLToPath(
  new URL('../../db/migrations/001_security_actions.sql', import.meta.url),
);
const MIGRATION_002 = fileURLToPath(
  new URL('../../db/migrations/002_rbac_admin.sql', import.meta.url),
);

const USER_CONTEXT: UserContext = {
  usuarioId: '00000000-0000-0000-0000-000000000000',
  email: 'perfiles@example.com',
  perfiles: [],
  requestId: 'req-perfiles',
};

/**
 * AC-004…AC-007: administración de perfiles del BO `Security.Perfil` contra la
 * BD de desarrollo (Neon, ADR-0001). Cada mutación notifica `ReloadPermissions`.
 */
describe('Security.Perfil — administración (integración)', () => {
  let db: Database;
  let perfil: Perfil;
  let reloads: number;
  let gestor: ReturnType<typeof gestorPerfilesTemporales>;

  const crearTemporal = async (nombre = nombrePerfilTemporal('Perfil')): Promise<number> => {
    const resultado = await perfil.crearPerfil({ name: nombre, description: 'temporal' });
    return gestor.registrar(resultado.profile.id);
  };

  beforeAll(async () => {
    db = new Database(loadConfig());
    await db.query(readFileSync(MIGRATION_001, 'utf8'));
    await db.query(readFileSync(MIGRATION_002, 'utf8'));
    perfil = new Perfil(db, USER_CONTEXT);
    gestor = gestorPerfilesTemporales(db);

    const port: InvalidationPort = {
      reloadPermissions: async () => {
        reloads += 1;
      },
      revokeUserTokens: async () => {},
    };
    setInvalidationPort(port);
  });

  afterEach(async () => {
    reloads = 0;
    await gestor.limpiar();
  });

  afterAll(async () => {
    setInvalidationPort(undefined);
    await db.close();
  });

  it('AC-004: LIST_PROFILES devuelve perfiles con uso y protección', async () => {
    const { profiles } = await perfil.listarPerfiles();

    expect(profiles.length).toBeGreaterThanOrEqual(9);
    expect(profiles.find((p) => p.name === 'Superusuario')).toMatchObject({
      protected: true,
      active: true,
    });
    expect(profiles.find((p) => p.name === 'Pasajero')).toMatchObject({
      protected: false,
      users: expect.any(Number),
      activeUsers: expect.any(Number),
    });

    const id = await crearTemporal();
    const { profiles: despues } = await perfil.listarPerfiles();
    expect(despues.find((p) => p.id === id)).toMatchObject({
      name: expect.any(String),
      description: 'temporal',
      active: true,
      protected: false,
      users: 0,
      activeUsers: 0,
    });
  });

  it('AC-005: CREATE_PROFILE crea el perfil con sus permisos base', async () => {
    const { profile, basePermissions } = await perfil.crearPerfil({
      name: nombrePerfilTemporal('Nuevo'),
      description: 'creado en la prueba',
    });
    gestor.registrar(profile.id);

    expect(profile).toMatchObject({
      id: expect.any(Number),
      description: 'creado en la prueba',
      active: true,
      protected: false,
    });
    expect([...basePermissions].sort()).toEqual([
      'ACTIVATE_MY_PROFILE',
      'DEACTIVATE_MY_PROFILE',
      'GET_MY_MENU',
      'GET_MY_PROFILE',
    ]);

    const permisos = await db.query<{ action: string }>(
      `SELECT m.action FROM permiso_metodo pm
       JOIN metodo m ON m.id = pm.metodo_id
       WHERE pm.perfil_id = $1 ORDER BY m.action`,
      [profile.id],
    );
    expect(permisos.rows.map((r) => r.action)).toEqual([
      'ACTIVATE_MY_PROFILE',
      'DEACTIVATE_MY_PROFILE',
      'GET_MY_MENU',
      'GET_MY_PROFILE',
    ]);
    expect(reloads).toBe(1);
  });

  it('AC-005: CREATE_PROFILE clona los permisos de la plantilla', async () => {
    const plantillaId = await crearTemporal(nombrePerfilTemporal('Plantilla'));
    await db.query(
      `INSERT INTO permiso_metodo (perfil_id, metodo_id)
       SELECT $1, id FROM metodo WHERE action = 'LIST_PROFILES'`,
      [plantillaId],
    );

    const { profile } = await perfil.crearPerfil({
      name: nombrePerfilTemporal('Clon'),
      templateProfileId: plantillaId,
    });
    gestor.registrar(profile.id);

    const permisos = await db.query<{ action: string }>(
      `SELECT m.action FROM permiso_metodo pm
       JOIN metodo m ON m.id = pm.metodo_id
       WHERE pm.perfil_id = $1 ORDER BY m.action`,
      [profile.id],
    );
    expect(permisos.rows.map((r) => r.action)).toEqual([
      'ACTIVATE_MY_PROFILE',
      'DEACTIVATE_MY_PROFILE',
      'GET_MY_MENU',
      'GET_MY_PROFILE',
      'LIST_PROFILES',
    ]);
  });

  it('AC-005: CREATE_PROFILE rechaza un nombre duplicado (409)', async () => {
    const nombre = nombrePerfilTemporal('Duplicado');
    await crearTemporal(nombre);

    await expect(perfil.crearPerfil({ name: nombre })).rejects.toMatchObject({
      code: 'CONFLICT',
      status: 409,
    });
    // Sin distinguir mayúsculas.
    await expect(perfil.crearPerfil({ name: nombre.toUpperCase() })).rejects.toMatchObject({
      code: 'CONFLICT',
    });
  });

  it('AC-006: EDIT_PROFILE actualiza nombre y descripción', async () => {
    const id = await crearTemporal();
    const nuevo = nombrePerfilTemporal('Editado');

    const { profile } = await perfil.editarPerfil({
      profileId: id,
      name: nuevo,
      description: 'editado',
    });

    expect(profile).toMatchObject({ id, name: nuevo, description: 'editado', protected: false });
    expect(reloads).toBe(2); // creación temporal + edición
  });

  it('AC-006: EDIT_PROFILE no renombra Superusuario (409) y rechaza duplicados (409)', async () => {
    const superusuario = await db.query<{ id: number }>(
      "SELECT id FROM perfil WHERE nombre_perfil = 'Superusuario'",
    );
    await expect(
      perfil.editarPerfil({
        profileId: superusuario.rows[0]!.id,
        name: nombrePerfilTemporal('Otro'),
      }),
    ).rejects.toMatchObject({ code: 'CONFLICT', status: 409 });

    const a = await crearTemporal();
    const nombreB = nombrePerfilTemporal('Otro');
    const b = await crearTemporal(nombreB);
    await expect(perfil.editarPerfil({ profileId: a, name: nombreB })).rejects.toMatchObject({
      code: 'CONFLICT',
    });
    expect(b).toBeGreaterThan(0);
  });

  it('AC-006: EDIT_PROFILE con perfil inexistente da 404', async () => {
    await expect(
      perfil.editarPerfil({ profileId: 2_000_000_000, name: nombrePerfilTemporal('X') }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND', status: 404 });
  });

  it('AC-007: SET_PROFILE_ACTIVE activa/desactiva (idempotente, changed)', async () => {
    const id = await crearTemporal();

    const baja = await perfil.cambiarEstadoPerfil({ profileId: id, active: false });
    expect(baja).toMatchObject({ profile: { id, active: false }, changed: true });

    const repetida = await perfil.cambiarEstadoPerfil({ profileId: id, active: false });
    expect(repetida).toMatchObject({ profile: { id, active: false }, changed: false });

    const alta = await perfil.cambiarEstadoPerfil({ profileId: id, active: true });
    expect(alta).toMatchObject({ profile: { id, active: true }, changed: true });
    expect(reloads).toBe(4); // creación temporal + 3 cambios
  });

  it('AC-007: SET_PROFILE_ACTIVE no desactiva Superusuario (409) ni acepta inexistentes (404)', async () => {
    const superusuario = await db.query<{ id: number }>(
      "SELECT id FROM perfil WHERE nombre_perfil = 'Superusuario'",
    );
    await expect(
      perfil.cambiarEstadoPerfil({ profileId: superusuario.rows[0]!.id, active: false }),
    ).rejects.toMatchObject({ code: 'CONFLICT', status: 409 });

    await expect(
      perfil.cambiarEstadoPerfil({ profileId: 2_000_000_000, active: true }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('AC-019: las mutaciones de perfil notifican ReloadPermissions post-commit', async () => {
    const id = await crearTemporal();
    expect(reloads).toBe(1); // creación
    await perfil.editarPerfil({ profileId: id, name: nombrePerfilTemporal('Notifica') });
    await perfil.cambiarEstadoPerfil({ profileId: id, active: false });
    expect(reloads).toBe(3);
  });

  it('el error de dominio es un ErrorNegocio tipado', async () => {
    const error = await perfil
      .editarPerfil({ profileId: 2_000_000_000, name: 'Xy' })
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ErrorNegocio);
  });
});

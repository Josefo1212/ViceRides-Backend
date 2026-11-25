import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { Perfil } from '../../src/bo/Security/Perfil.js';
import { loadConfig } from '../../src/config/env.js';
import { Database } from '../../src/database/Database.js';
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
  email: 'permisos@example.com',
  perfiles: [],
  requestId: 'req-permisos',
};

/**
 * AC-008, AC-009: permisos `perfil × action` del BO `Security.Perfil` contra la
 * BD de desarrollo (Neon, ADR-0001). Cada mutación notifica `ReloadPermissions`.
 */
describe('Security.Perfil — permisos (integración)', () => {
  let db: Database;
  let perfil: Perfil;
  let reloads: number;
  let gestor: ReturnType<typeof gestorPerfilesTemporales>;

  const crearTemporal = async (): Promise<number> => {
    const { profile } = await perfil.crearPerfil({ name: nombrePerfilTemporal('Perm') });
    return gestor.registrar(profile.id);
  };

  const tienePermiso = async (perfilId: number, action: string): Promise<boolean> => {
    const result = await db.query<{ n: number }>(
      `SELECT count(*)::int AS n
       FROM permiso_metodo pm
       JOIN metodo m ON m.id = pm.metodo_id
       WHERE pm.perfil_id = $1 AND m.action = $2`,
      [perfilId, action],
    );
    return result.rows[0]!.n === 1;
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

  it('AC-008: LIST_PERMISSIONS devuelve el catálogo activo con assigned y critical', async () => {
    const id = await crearTemporal();

    const { profile, actions } = await perfil.listarPermisos({ profileId: id });

    expect(profile).toMatchObject({ id, name: expect.any(String) });
    expect(actions.length).toBeGreaterThan(0);

    const base = actions.find((a) => a.action === 'GET_MY_PROFILE');
    expect(base).toMatchObject({ assigned: true, critical: true });

    const admin = actions.find((a) => a.action === 'LIST_PROFILES');
    expect(admin).toMatchObject({ assigned: false, critical: true });

    const auto = actions.find((a) => a.action === 'ACTIVATE_MY_PROFILE');
    expect(auto).toMatchObject({ assigned: true, critical: false });

    expect(actions.every((a) => typeof a.assigned === 'boolean')).toBe(true);
  });

  it('AC-008: LIST_PERMISSIONS con perfil inexistente da 404', async () => {
    await expect(perfil.listarPermisos({ profileId: 2_000_000_000 })).rejects.toMatchObject({
      code: 'NOT_FOUND',
      status: 404,
    });
  });

  it('AC-009: GRANT_PERMISSION concede e es idempotente', async () => {
    const id = await crearTemporal();
    expect(await tienePermiso(id, 'LIST_PROFILES')).toBe(false);

    const primera = await perfil.concederPermiso({ profileId: id, action: 'LIST_PROFILES' });
    expect(primera).toMatchObject({ assigned: true, alreadyAssigned: false });
    expect(await tienePermiso(id, 'LIST_PROFILES')).toBe(true);

    const repetida = await perfil.concederPermiso({ profileId: id, action: 'LIST_PROFILES' });
    expect(repetida).toMatchObject({ assigned: true, alreadyAssigned: true });
    expect(reloads).toBe(3); // creación + 2 concesiones
  });

  it('AC-009: REVOKE_PERMISSION revoca e es idempotente', async () => {
    const id = await crearTemporal();

    const primera = await perfil.revocarPermiso({ profileId: id, action: 'ACTIVATE_MY_PROFILE' });
    expect(primera).toMatchObject({ assigned: false, alreadyRemoved: false });
    expect(await tienePermiso(id, 'ACTIVATE_MY_PROFILE')).toBe(false);

    const repetida = await perfil.revocarPermiso({ profileId: id, action: 'ACTIVATE_MY_PROFILE' });
    expect(repetida).toMatchObject({ assigned: false, alreadyRemoved: true });
  });

  it('AC-009: REVOKE_PERMISSION de un método crítico a Superusuario da 409', async () => {
    const superusuario = await db.query<{ id: number }>(
      "SELECT id FROM perfil WHERE nombre_perfil = 'Superusuario'",
    );
    const id = superusuario.rows[0]!.id;

    await expect(
      perfil.revocarPermiso({ profileId: id, action: 'GRANT_PERMISSION' }),
    ).rejects.toMatchObject({ code: 'CONFLICT', status: 409 });

    // El permiso crítico sigue en su sitio (la guarda corta antes del DELETE).
    expect(await tienePermiso(id, 'GRANT_PERMISSION')).toBe(true);
  });

  it('AC-009: perfil o acción inexistente da 404', async () => {
    const id = await crearTemporal();
    await expect(
      perfil.concederPermiso({ profileId: 2_000_000_000, action: 'LIST_PROFILES' }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(
      perfil.concederPermiso({ profileId: id, action: 'NO_EXISTE' }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(
      perfil.revocarPermiso({ profileId: id, action: 'NO_EXISTE' }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});

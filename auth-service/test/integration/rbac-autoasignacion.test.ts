import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Perfil } from '../../src/bo/Security/Perfil.js';
import { loadConfig } from '../../src/config/env.js';
import { Database } from '../../src/database/Database.js';
import type { UserContext } from '../../src/lib/context.js';
import { setInvalidationPort, type InvalidationPort } from '../../src/lib/invalidation.js';
import { provisionFixtures, type AuthFixtures } from './support/auth-fixtures.js';

const MIGRATION_001 = fileURLToPath(
  new URL('../../db/migrations/001_security_actions.sql', import.meta.url),
);
const MIGRATION_002 = fileURLToPath(
  new URL('../../db/migrations/002_rbac_admin.sql', import.meta.url),
);

/**
 * AC-010, AC-011: auto-asignación del BO `Security.Perfil` contra la BD de
 * desarrollo (Neon, ADR-0001). Cada cambio notifica `RevokeUserTokens` una vez.
 */
describe('Security.Perfil — auto-asignación (integración)', () => {
  let db: Database;
  let fixtures: AuthFixtures;
  let perfil: Perfil;
  let usuarioId: string;
  let email: string;
  let revocaciones: string[];
  let perfiles: Record<string, number>;

  const idPerfil = async (nombre: string): Promise<number> => {
    const result = await db.query<{ id: number }>(
      'SELECT id FROM perfil WHERE nombre_perfil = $1',
      [nombre],
    );
    return result.rows[0]!.id;
  };

  const fijarPerfiles = async (ids: number[]): Promise<void> => {
    await db.query('DELETE FROM usuario_perfil WHERE usuario_id = $1', [usuarioId]);
    for (const id of ids) {
      await db.query('INSERT INTO usuario_perfil (usuario_id, perfil_id) VALUES ($1, $2)', [
        usuarioId,
        id,
      ]);
    }
  };

  beforeAll(async () => {
    db = new Database(loadConfig());
    await db.query(readFileSync(MIGRATION_001, 'utf8'));
    await db.query(readFileSync(MIGRATION_002, 'utf8'));
    fixtures = await provisionFixtures(db);

    const sufijo = randomUUID().slice(0, 8);
    email = `auto-${sufijo}@example.com`;
    const persona = await db.query<{ id: string }>(
      `INSERT INTO persona (cedula, nombres, apellidos, email, telefono, ciudad_id)
       VALUES ($1, 'Auto', 'Asigna', $2, '+584121234567', $3)
       RETURNING id`,
      [`A${sufijo}`, email, fixtures.ciudadId],
    );
    const usuario = await db.query<{ id: string }>(
      `INSERT INTO usuario (persona_id, username, password_hash)
       VALUES ($1, $2, 'no-usada-en-la-prueba')
       RETURNING id`,
      [persona.rows[0]!.id, `auto${sufijo}`],
    );
    usuarioId = usuario.rows[0]!.id;

    const contexto: UserContext = {
      usuarioId,
      email,
      perfiles: [],
      requestId: 'req-auto',
    };
    perfil = new Perfil(db, contexto);

    perfiles = {
      Pasajero: await idPerfil('Pasajero'),
      ClienteDelivery: await idPerfil('ClienteDelivery'),
      Conductor: await idPerfil('Conductor'),
    };

    const port: InvalidationPort = {
      reloadPermissions: async () => {},
      revokeUserTokens: async (id) => {
        revocaciones.push(id);
      },
    };
    setInvalidationPort(port);
  });

  beforeEach(async () => {
    revocaciones = [];
    await fijarPerfiles([]);
  });

  afterAll(async () => {
    setInvalidationPort(undefined);
    await db.query('DELETE FROM usuario_perfil WHERE usuario_id = $1', [usuarioId]);
    await db.query('DELETE FROM usuario WHERE id = $1', [usuarioId]);
    await db.query('DELETE FROM persona WHERE lower(email) = lower($1)', [email]);
    await fixtures.cleanup([email]);
    await db.close();
  });

  it('AC-010: ACTIVATE_MY_PROFILE asigna un perfil auto-asignable (idempotente)', async () => {
    const primera = await perfil.activarMiPerfil({ profileId: perfiles.Pasajero! });
    expect(primera.profiles.map((p) => p.name)).toEqual(['Pasajero']);
    expect(revocaciones).toEqual([usuarioId]);

    const repetida = await perfil.activarMiPerfil({ profileId: perfiles.Pasajero! });
    expect(repetida.profiles.map((p) => p.name)).toEqual(['Pasajero']);
    expect(revocaciones).toEqual([usuarioId]); // sin cambio, sin nueva notificación
  });

  it('AC-010: ACTIVATE_MY_PROFILE rechaza perfiles no auto-asignables (403)', async () => {
    await expect(perfil.activarMiPerfil({ profileId: perfiles.Conductor! })).rejects.toMatchObject({
      code: 'FORBIDDEN',
      status: 403,
    });
  });

  it('AC-010: ACTIVATE_MY_PROFILE rechaza perfiles inactivos (403) y ausentes (404)', async () => {
    await db.query("UPDATE perfil SET activo = false WHERE nombre_perfil = 'ClienteDelivery'");
    try {
      await expect(
        perfil.activarMiPerfil({ profileId: perfiles.ClienteDelivery! }),
      ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    } finally {
      await db.query("UPDATE perfil SET activo = true WHERE nombre_perfil = 'ClienteDelivery'");
    }

    await expect(perfil.activarMiPerfil({ profileId: 2_000_000_000 })).rejects.toMatchObject({
      code: 'NOT_FOUND',
      status: 404,
    });
  });

  it('AC-011: DEACTIVATE_MY_PROFILE no deja la cuenta sin perfiles (409)', async () => {
    await fijarPerfiles([perfiles.Pasajero!]);

    await expect(
      perfil.desactivarMiPerfil({ profileId: perfiles.Pasajero! }),
    ).rejects.toMatchObject({ code: 'CONFLICT', status: 409 });

    const actuales = await db.query('SELECT 1 FROM usuario_perfil WHERE usuario_id = $1', [
      usuarioId,
    ]);
    expect(actuales.rowCount).toBe(1); // conserva su perfil
  });

  it('AC-011: DEACTIVATE_MY_PROFILE quita un perfil auto-asignable (idempotente)', async () => {
    await fijarPerfiles([perfiles.Pasajero!, perfiles.ClienteDelivery!]);

    const primera = await perfil.desactivarMiPerfil({ profileId: perfiles.Pasajero! });
    expect(primera.profiles.map((p) => p.name)).toEqual(['ClienteDelivery']);
    expect(revocaciones).toEqual([usuarioId]);

    const repetida = await perfil.desactivarMiPerfil({ profileId: perfiles.Pasajero! });
    expect(repetida.profiles.map((p) => p.name)).toEqual(['ClienteDelivery']);
    expect(revocaciones).toEqual([usuarioId]); // sin cambio
  });

  it('AC-011: DEACTIVATE_MY_PROFILE rechaza perfiles no auto-asignables (403)', async () => {
    await fijarPerfiles([perfiles.Pasajero!, perfiles.Conductor!]);
    await expect(
      perfil.desactivarMiPerfil({ profileId: perfiles.Conductor! }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN', status: 403 });
  });

  it('AC-020: la auto-asignación notifica RevokeUserTokens con el usuario', async () => {
    await perfil.activarMiPerfil({ profileId: perfiles.Pasajero! });
    expect(revocaciones).toEqual([usuarioId]);
  });
});

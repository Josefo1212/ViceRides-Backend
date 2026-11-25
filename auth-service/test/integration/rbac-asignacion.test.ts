import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Asignacion } from '../../src/bo/Security/Asignacion.js';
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
 * AC-012…AC-015: asignación administrada del BO `Security.Asignacion` contra la
 * BD de desarrollo (Neon, ADR-0001). Guardas de escalada y anti-bloqueo.
 */
describe('Security.Asignacion (integración)', () => {
  let db: Database;
  let fixtures: AuthFixtures;
  let objetivoId: string;
  let superId: string;
  let emails: string[];
  let revocaciones: string[];
  let perfiles: Record<string, number>;

  const contexto = (perfilIds: number[]): UserContext => ({
    usuarioId: randomUUID(),
    email: 'solicitante@example.com',
    perfiles: perfilIds,
    requestId: 'req-asignacion',
  });

  const idPerfil = async (nombre: string): Promise<number> => {
    const result = await db.query<{ id: number }>(
      'SELECT id FROM perfil WHERE nombre_perfil = $1',
      [nombre],
    );
    return result.rows[0]!.id;
  };

  const crearUsuario = async (prefijo: string): Promise<{ id: string; email: string }> => {
    const sufijo = randomUUID().slice(0, 8);
    const email = `${prefijo}-${sufijo}@example.com`;
    const persona = await db.query<{ id: string }>(
      `INSERT INTO persona (cedula, nombres, apellidos, email, telefono, ciudad_id)
       VALUES ($1, 'Asig', 'Nacion', $2, '+584121234567', $3)
       RETURNING id`,
      [`${prefijo[0]!.toUpperCase()}${sufijo}`, email, fixtures.ciudadId],
    );
    const usuario = await db.query<{ id: string }>(
      `INSERT INTO usuario (persona_id, username, password_hash)
       VALUES ($1, $2, 'no-usada-en-la-prueba')
       RETURNING id`,
      [persona.rows[0]!.id, `${prefijo}${sufijo}`],
    );
    emails.push(email);
    return { id: usuario.rows[0]!.id, email };
  };

  const fijarPerfiles = async (userId: string, ids: number[]): Promise<void> => {
    await db.query('DELETE FROM usuario_perfil WHERE usuario_id = $1', [userId]);
    for (const id of ids) {
      await db.query('INSERT INTO usuario_perfil (usuario_id, perfil_id) VALUES ($1, $2)', [
        userId,
        id,
      ]);
    }
  };

  const nombresDe = async (userId: string): Promise<string[]> => {
    const result = await db.query<{ nombre_perfil: string }>(
      `SELECT p.nombre_perfil FROM usuario_perfil up
       JOIN perfil p ON p.id = up.perfil_id
       WHERE up.usuario_id = $1 ORDER BY p.nombre_perfil`,
      [userId],
    );
    return result.rows.map((r) => r.nombre_perfil);
  };

  beforeAll(async () => {
    db = new Database(loadConfig());
    await db.query(readFileSync(MIGRATION_001, 'utf8'));
    await db.query(readFileSync(MIGRATION_002, 'utf8'));
    fixtures = await provisionFixtures(db);
    emails = [];
    revocaciones = [];

    objetivoId = (await crearUsuario('objetivo')).id;
    superId = (await crearUsuario('super')).id;

    perfiles = {
      Pasajero: await idPerfil('Pasajero'),
      ClienteDelivery: await idPerfil('ClienteDelivery'),
      Conductor: await idPerfil('Conductor'),
      OperadorFlota: await idPerfil('OperadorFlota'),
      Superusuario: await idPerfil('Superusuario'),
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
    await fijarPerfiles(objetivoId, []);
    await fijarPerfiles(superId, []);
  });

  afterAll(async () => {
    setInvalidationPort(undefined);
    for (const id of [objetivoId, superId]) {
      await db.query('DELETE FROM usuario_perfil WHERE usuario_id = $1', [id]);
      await db.query('DELETE FROM usuario WHERE id = $1', [id]);
    }
    for (const email of emails) {
      await db.query('DELETE FROM persona WHERE lower(email) = lower($1)', [email]);
    }
    await fixtures.cleanup(emails);
    await db.close();
  });

  it('AC-012: SET_USER_PROFILES reemplaza el conjunto y notifica la revocación', async () => {
    await fijarPerfiles(objetivoId, [perfiles.Pasajero!]);
    const asignacion = new Asignacion(db, contexto([perfiles.Superusuario!]));

    const primera = await asignacion.establecerPerfilesUsuario({
      userId: objetivoId,
      profileIds: [perfiles.Pasajero!, perfiles.ClienteDelivery!],
    });
    expect(primera.userId).toBe(objetivoId);
    expect(primera.profiles.map((p) => p.name).sort()).toEqual(['ClienteDelivery', 'Pasajero']);
    expect(await nombresDe(objetivoId)).toEqual(['ClienteDelivery', 'Pasajero']);
    expect(revocaciones).toEqual([objetivoId]);

    const segunda = await asignacion.establecerPerfilesUsuario({
      userId: objetivoId,
      profileIds: [perfiles.Conductor!],
    });
    expect(segunda.profiles.map((p) => p.name)).toEqual(['Conductor']);
    expect(await nombresDe(objetivoId)).toEqual(['Conductor']);
  });

  it('AC-012: SET_USER_PROFILES con perfil inexistente o inactivo da 400', async () => {
    const asignacion = new Asignacion(db, contexto([perfiles.Superusuario!]));

    await expect(
      asignacion.establecerPerfilesUsuario({ userId: objetivoId, profileIds: [2_000_000_000] }),
    ).rejects.toMatchObject({ status: 400 });

    await db.query("UPDATE perfil SET activo = false WHERE nombre_perfil = 'Conductor'");
    try {
      await expect(
        asignacion.establecerPerfilesUsuario({
          userId: objetivoId,
          profileIds: [perfiles.Conductor!],
        }),
      ).rejects.toMatchObject({ status: 400 });
    } finally {
      await db.query("UPDATE perfil SET activo = true WHERE nombre_perfil = 'Conductor'");
    }
  });

  it('AC-012: SET_USER_PROFILES con usuario inexistente da 404', async () => {
    const asignacion = new Asignacion(db, contexto([perfiles.Superusuario!]));
    await expect(
      asignacion.establecerPerfilesUsuario({
        userId: randomUUID(),
        profileIds: [perfiles.Pasajero!],
      }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND', status: 404 });
  });

  it('AC-013: LIST_USER_PROFILES devuelve el conjunto con activos e inactivos', async () => {
    const asignacion = new Asignacion(db, contexto([perfiles.Superusuario!]));
    await asignacion.establecerPerfilesUsuario({
      userId: objetivoId,
      profileIds: [perfiles.Pasajero!, perfiles.Conductor!],
    });

    await db.query("UPDATE perfil SET activo = false WHERE nombre_perfil = 'Conductor'");
    try {
      const {
        userId,
        username,
        active,
        profiles: lista,
      } = await asignacion.listarPerfilesDeUsuario({ userId: objetivoId });
      expect(userId).toBe(objetivoId);
      expect(username).toEqual(expect.any(String));
      expect(active).toBe(true);
      expect(lista.find((p) => p.name === 'Conductor')).toMatchObject({ active: false });
      expect(lista.find((p) => p.name === 'Pasajero')).toMatchObject({ active: true });
    } finally {
      await db.query("UPDATE perfil SET activo = true WHERE nombre_perfil = 'Conductor'");
    }
  });

  it('AC-013: LIST_USER_PROFILES con usuario inexistente da 404', async () => {
    const asignacion = new Asignacion(db, contexto([perfiles.Superusuario!]));
    await expect(
      asignacion.listarPerfilesDeUsuario({ userId: randomUUID() }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND', status: 404 });
  });

  it('AC-014: un solicitante sin Superusuario no puede asignar un perfil privilegiado (403)', async () => {
    const asignacion = new Asignacion(db, contexto([perfiles.Pasajero!]));
    await expect(
      asignacion.establecerPerfilesUsuario({
        userId: objetivoId,
        profileIds: [perfiles.OperadorFlota!],
      }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN', status: 403 });
    expect(await nombresDe(objetivoId)).toEqual([]);
  });

  it('AC-014: un solicitante sin Superusuario sí puede asignar perfiles no privilegiados', async () => {
    const asignacion = new Asignacion(db, contexto([perfiles.Pasajero!]));
    const resultado = await asignacion.establecerPerfilesUsuario({
      userId: objetivoId,
      profileIds: [perfiles.Conductor!],
    });
    expect(resultado.profiles.map((p) => p.name)).toEqual(['Conductor']);
  });

  it('AC-015: SET_USER_PROFILES no deja el sistema sin Superusuario activo (409)', async () => {
    await fijarPerfiles(superId, [perfiles.Superusuario!]);

    // Aísla a `superId` como único superusuario activo (y lo restaura al final).
    const otros = await db.query<{ usuario_id: string }>(
      `SELECT up.usuario_id FROM usuario_perfil up
       JOIN perfil p ON p.id = up.perfil_id AND p.nombre_perfil = 'Superusuario'
       WHERE up.usuario_id <> $1`,
      [superId],
    );
    const respaldo = otros.rows.map((r) => r.usuario_id);
    await db.query(
      `DELETE FROM usuario_perfil up USING perfil p
       WHERE up.perfil_id = p.id AND p.nombre_perfil = 'Superusuario' AND up.usuario_id <> $1`,
      [superId],
    );

    try {
      const asignacion = new Asignacion(db, contexto([perfiles.Superusuario!]));
      await expect(
        asignacion.establecerPerfilesUsuario({
          userId: superId,
          profileIds: [perfiles.Pasajero!],
        }),
      ).rejects.toMatchObject({ code: 'CONFLICT', status: 409 });
      expect(await nombresDe(superId)).toEqual(['Superusuario']);
    } finally {
      for (const id of respaldo) {
        await db.query(
          `INSERT INTO usuario_perfil (usuario_id, perfil_id)
           SELECT $1, id FROM perfil WHERE nombre_perfil = 'Superusuario'
           ON CONFLICT DO NOTHING`,
          [id],
        );
      }
    }
  });
});

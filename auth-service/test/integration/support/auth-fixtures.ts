import { randomUUID } from 'node:crypto';
import type { Database } from '../../../src/database/Database.js';

export interface AuthFixtures {
  /** Ciudad temporal para el registro. */
  readonly ciudadId: number;
  /** Borra los usuarios creados por la prueba y los datos temporales. */
  readonly cleanup: (emails: readonly string[]) => Promise<void>;
}

const sufijo = (): string => randomUUID().slice(0, 8);

/**
 * Provisiona datos temporales para las pruebas de integración: una
 * `entidad_federal` + `ciudad` únicas y el perfil `Pasajero` si falta. Todo se
 * elimina en `cleanup` (ADR-0001: BD de desarrollo, sin contenedores).
 */
export const provisionFixtures = async (db: Database): Promise<AuthFixtures> => {
  const entidad = await db.query('INSERT INTO entidad_federal (nombre) VALUES ($1) RETURNING id', [
    `Test-EF-${sufijo()}`,
  ]);
  const entidadId = entidad.rows[0]?.id as number;

  const ciudad = await db.query(
    'INSERT INTO ciudad (entidad_federal_id, nombre) VALUES ($1, $2) RETURNING id',
    [entidadId, `Test-Ciudad-${sufijo()}`],
  );
  const ciudadId = ciudad.rows[0]?.id as number;

  const perfil = await db.query(
    `INSERT INTO perfil (nombre_perfil, descripcion)
     VALUES ('Pasajero', 'Solicita y califica viajes')
     ON CONFLICT (nombre_perfil) DO NOTHING
     RETURNING id`,
  );
  const perfilCreado = perfil.rows.length > 0;
  const perfilId =
    (perfil.rows[0]?.id as number | undefined) ??
    ((await db.query('SELECT id FROM perfil WHERE nombre_perfil = $1', ['Pasajero'])).rows[0]
      ?.id as number);

  const cleanup = async (emails: readonly string[]): Promise<void> => {
    const lista = emails.map((email) => email.toLowerCase());
    await db.query(
      `DELETE FROM refresh_token
       WHERE usuario_id IN (
         SELECT u.id FROM usuario u
         JOIN persona p ON p.id = u.persona_id
         WHERE lower(p.email) = ANY($1::text[])
       )`,
      [lista],
    );
    await db.query(
      `DELETE FROM usuario_perfil
       WHERE usuario_id IN (
         SELECT u.id FROM usuario u
         JOIN persona p ON p.id = u.persona_id
         WHERE lower(p.email) = ANY($1::text[])
       )`,
      [lista],
    );
    await db.query(
      'DELETE FROM usuario WHERE persona_id IN (SELECT id FROM persona WHERE lower(email) = ANY($1::text[]))',
      [lista],
    );
    await db.query('DELETE FROM persona WHERE lower(email) = ANY($1::text[])', [lista]);
    if (perfilCreado) {
      const referencias = await db.query(
        'SELECT 1 FROM usuario_perfil WHERE perfil_id = $1 LIMIT 1',
        [perfilId],
      );
      if (referencias.rowCount === 0) {
        await db.query('DELETE FROM perfil WHERE id = $1', [perfilId]);
      }
    }
    await db.query('DELETE FROM ciudad WHERE id = $1', [ciudadId]);
    await db.query('DELETE FROM entidad_federal WHERE id = $1', [entidadId]);
  };

  return { ciudadId, cleanup };
};

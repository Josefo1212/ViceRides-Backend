import { randomUUID } from 'node:crypto';
import type { Database } from '../../../src/database/Database.js';

/** Nombre de perfil temporal válido (`^[A-Za-z][A-Za-z0-9]{2,49}$`). */
export const nombrePerfilTemporal = (base: string): string =>
  `${base}${randomUUID().replace(/-/g, '').slice(0, 8)}`;

export interface GestorPerfiles {
  /** Recuerda un perfil creado por la prueba para borrarlo al final. */
  readonly registrar: (id: number) => number;
  /** Borra los perfiles temporales (y sus referencias). */
  readonly limpiar: () => Promise<void>;
}

/**
 * Gestor de perfiles temporales para las pruebas de RBAC: evita dejar basura en
 * la BD de desarrollo (ADR-0001). Borra `permiso_metodo`/`usuario_perfil` antes
 * que `perfil` (sin `ON DELETE CASCADE`).
 */
export const gestorPerfilesTemporales = (db: Database): GestorPerfiles => {
  const ids: number[] = [];

  const registrar = (id: number): number => {
    ids.push(id);
    return id;
  };

  const limpiar = async (): Promise<void> => {
    for (const id of ids) {
      await db.query('DELETE FROM permiso_metodo WHERE perfil_id = $1', [id]);
      await db.query('DELETE FROM usuario_perfil WHERE perfil_id = $1', [id]);
      await db.query('DELETE FROM perfil WHERE id = $1', [id]);
    }
    ids.length = 0;
  };

  return { registrar, limpiar };
};

import { z } from 'zod';
import { rbacActionSchemas } from './rbac.dto.js';

/**
 * Registro de esquemas Zod por `action` (Art. 3.6).
 *
 * Cada `action` pública DEBE tener aquí su esquema; una `action` sin esquema NO
 * se ejecuta (`validate` responde `500 INTERNAL_ERROR` y el arranque la avisa
 * por log).
 */
export const actionSchemas = {
  /** Datos públicos del usuario autenticado (BO `Security.Perfil.miPerfil`). */
  GET_MY_PROFILE: z.strictObject({}),
  /**
   * Menú del perfil activo (spec 009, BO `Security.Menu.miMenu`). Sin `profileId`
   * devuelve la unión de los perfiles de la sesión; con `profileId` (entero
   * positivo) solo ese perfil, siempre que pertenezca a la sesión.
   */
  GET_MY_MENU: z.strictObject({
    profileId: z.coerce.number().int().positive().optional(),
  }),
  /** Administración del RBAC (spec 006). */
  ...rbacActionSchemas,
} as const;

export type ActionName = keyof typeof actionSchemas;

const REGISTRY: Record<string, z.ZodType> = actionSchemas;

/** Esquema de una `action`, o `undefined` si no está registrada. */
export const schemaFor = (action: string): z.ZodType | undefined => REGISTRY[action];

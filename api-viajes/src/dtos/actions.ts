import { z } from 'zod';

/**
 * Registro de esquemas Zod por `action` (Art. 3.6).
 *
 * Cada `action` pública DEBE tener aquí su esquema; una `action` sin esquema NO
 * se ejecuta (`validate` responde `500 INTERNAL_ERROR`).
 */
export const actionSchemas = {
  /** Contexto de sesión del usuario autenticado (BO `Trips.Contexto.miContexto`). */
  GET_MY_CONTEXT: z.strictObject({}),
} as const;

export type ActionName = keyof typeof actionSchemas;

const REGISTRY: Record<string, z.ZodType> = actionSchemas;

/** Esquema de una `action`, o `undefined` si no está registrada. */
export const schemaFor = (action: string): z.ZodType | undefined => REGISTRY[action];

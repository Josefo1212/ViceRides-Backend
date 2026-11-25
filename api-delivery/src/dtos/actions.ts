import { z } from 'zod';

/**
 * Registro de esquemas Zod por `action` (Art. 3.6).
 *
 * Cada `action` pública DEBE tener aquí su esquema; una `action` sin esquema NO
 * se ejecuta (`validate` responde `500 INTERNAL_ERROR`). En `020` solo existe
 * `GET_DELIVERY_CONTEXT`, sin parámetros: identidad y permisos vienen del JWT y
 * del descriptor resuelto por `cache-service`, nunca del cliente (AC-009).
 */
export const actionSchemas = {
  /** Contexto de sesión (BO `Delivery.Contexto.miContexto`). */
  GET_DELIVERY_CONTEXT: z.strictObject({}),
} as const;

export type ActionName = keyof typeof actionSchemas;

const REGISTRY: Record<string, z.ZodType> = actionSchemas;

/** Esquema de una `action`, o `undefined` si no está registrada. */
export const schemaFor = (action: string): z.ZodType | undefined => REGISTRY[action];

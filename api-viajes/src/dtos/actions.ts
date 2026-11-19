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

  /** Listado paginado de zonas con filtros opcionales (BO `Trips.Zona.listarZonas`). */
  LIST_ZONES: z.strictObject({
    cityId: z.int().positive().optional(),
    isActive: z.boolean().optional(),
    page: z.int().positive().max(100_000).optional(),
    pageSize: z.int().positive().max(100).optional(),
  }),

  /** Alta de una zona en una ciudad (BO `Trips.Zona.crearZona`). */
  CREATE_ZONE: z.strictObject({
    cityId: z.int().positive(),
    name: z.string().trim().min(1).max(80),
  }),

  /** Renombra una zona (BO `Trips.Zona.editarZona`). */
  EDIT_ZONE: z.strictObject({
    zoneId: z.int().positive(),
    name: z.string().trim().min(1).max(80),
  }),

  /** Activa o desactiva una zona, baja lógica (BO `Trips.Zona.cambiarEstadoZona`). */
  SET_ZONE_ACTIVE: z.strictObject({
    zoneId: z.int().positive(),
    isActive: z.boolean(),
  }),
} as const;

export type ActionName = keyof typeof actionSchemas;

const REGISTRY: Record<string, z.ZodType> = actionSchemas;

/** Esquema de una `action`, o `undefined` si no está registrada. */
export const schemaFor = (action: string): z.ZodType | undefined => REGISTRY[action];
